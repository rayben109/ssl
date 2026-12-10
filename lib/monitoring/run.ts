/**
 * One monitoring run: claim due domains in bounded batches, inspect their
 * certificates, persist results, queue threshold notifications, then deliver
 * pending email — all inside a time budget so serverless functions finish.
 *
 * Overlapping runs are safe: domains are claimed with an atomic
 * UPDATE ... WHERE id IN (SELECT ... FOR UPDATE SKIP LOCKED) that sets a lease,
 * and results are only written while the lease is still ours.
 */
import { and, asc, eq, inArray, isNull, lt, lte, or, sql } from "drizzle-orm"
import type { Db } from "@/lib/db/client"
import { checkResults, monitoredDomains, monitoringRuns, type MonitoredDomain } from "@/lib/db/schema"
import type { Mailer } from "@/lib/email/mailer"
import { daysUntil, inspectCertificate, mapWithConcurrency, type InspectResult } from "@/lib/ssl/inspect"
import { getMonitorConfig, type MonitorConfig } from "./config"
import { logger as rootLogger, type Logger } from "./logger"
import { deliverNotifications, queueExpiryNotifications } from "./notifications"
import { currentThreshold, statusFor } from "./thresholds"

export type InspectFn = (hostname: string, port: number, timeoutMs: number) => Promise<InspectResult>

/** check_results.error_code on a successful check whose servers disagree. */
export const SERVER_MISMATCH = "SERVER_MISMATCH"

export interface RunOptions {
  db: Db
  trigger: "cron" | "manual" | "cli" | "test"
  /** null/undefined = skip delivery (notifications stay pending). */
  mailer?: Mailer | null
  config?: Partial<MonitorConfig>
  inspect?: InspectFn
  /** Clock for business timestamps (injectable for tests). */
  now?: () => Date
  log?: Logger
  /** Only check these domain IDs (manual "check now"). They must still be due. */
  onlyDomainIds?: string[]
}

export interface RunSummary {
  runId: string
  status: "completed" | "failed"
  startedAt: string
  finishedAt: string
  durationMs: number
  domainsChecked: number
  domainsSucceeded: number
  domainsFailed: number
  notificationsQueued: number
  notificationsSent: number
  notificationsFailed: number
  notificationsRetryScheduled: number
  timeBudgetExhausted: boolean
  deliverySkipped: boolean
  error?: string
}

const defaultInspect: InspectFn = (hostname, port, timeoutMs) =>
  inspectCertificate(hostname, { port, timeoutMs })

export async function runMonitoring(opts: RunOptions): Promise<RunSummary> {
  const config = { ...getMonitorConfig(), ...opts.config }
  const now = opts.now ?? (() => new Date())
  const inspect = opts.inspect ?? defaultInspect
  const { db } = opts
  const startedMs = Date.now()
  const deadline = startedMs + config.timeBudgetMs
  // Leave ~30% of the budget for email delivery.
  const checkDeadline = startedMs + Math.floor(config.timeBudgetMs * 0.7)

  const [run] = await db
    .insert(monitoringRuns)
    .values({ trigger: opts.trigger, startedAt: now() })
    .returning({ id: monitoringRuns.id, startedAt: monitoringRuns.startedAt })
  const runId = run.id
  const log = (opts.log ?? rootLogger).child({ runId })
  log.info("run.started", { trigger: opts.trigger, batchSize: config.batchSize, concurrency: config.concurrency })

  const totals = {
    domainsChecked: 0,
    domainsSucceeded: 0,
    domainsFailed: 0,
    notificationsQueued: 0,
    notificationsSent: 0,
    notificationsFailed: 0,
    notificationsRetryScheduled: 0,
  }
  let timeBudgetExhausted = false
  let deliverySkipped = false
  let error: string | undefined

  try {
    // ---- Phase 1: certificate checks --------------------------------------
    while (true) {
      const remaining = checkDeadline - Date.now()
      // Worst case a batch takes ceil(n / concurrency) * timeout; only claim what fits.
      const fits = Math.floor(remaining / (config.checkTimeoutMs + 1_000)) * config.concurrency
      const limit = Math.min(config.batchSize, fits)
      if (limit <= 0) {
        timeBudgetExhausted = (await countDue(db, now(), opts.onlyDomainIds)) > 0
        break
      }

      const claimed = await claimDomains(db, { runId, limit, now: now(), leaseMs: config.leaseMs, onlyIds: opts.onlyDomainIds })
      if (!claimed.length) break
      log.info("batch.claimed", { count: claimed.length })

      await mapWithConcurrency(claimed, config.concurrency, async (domain) => {
        const outcome = await checkDomain(db, domain, { runId, config, inspect, now, log })
        totals.domainsChecked++
        if (outcome.ok) totals.domainsSucceeded++
        else totals.domainsFailed++
        totals.notificationsQueued += outcome.queued
      })
    }

    // ---- Phase 2: email delivery -------------------------------------------
    if (opts.mailer) {
      const stats = await deliverNotifications(db, {
        mailer: opts.mailer,
        runId,
        config,
        now,
        log,
        deadline,
      })
      totals.notificationsSent = stats.sent
      totals.notificationsFailed = stats.failed
      totals.notificationsRetryScheduled = stats.retryScheduled
    } else {
      deliverySkipped = true
      log.warn("delivery.skipped", { reason: "SMTP is not configured; notifications remain pending" })
    }

    // ---- Phase 3: housekeeping ---------------------------------------------
    const cutoff = new Date(now().getTime() - config.historyRetentionDays * 86_400_000)
    await db.delete(checkResults).where(lt(checkResults.checkedAt, cutoff))
  } catch (err) {
    error = err instanceof Error ? err.message : String(err)
    log.error("run.failed", { error })
  }

  const finishedAt = now()
  await db
    .update(monitoringRuns)
    .set({
      status: error ? "failed" : "completed",
      finishedAt,
      domainsChecked: totals.domainsChecked,
      domainsSucceeded: totals.domainsSucceeded,
      domainsFailed: totals.domainsFailed,
      notificationsQueued: totals.notificationsQueued,
      notificationsSent: totals.notificationsSent,
      notificationsFailed: totals.notificationsFailed,
      timeBudgetExhausted,
      error: error ?? null,
    })
    .where(eq(monitoringRuns.id, runId))

  const summary: RunSummary = {
    runId,
    status: error ? "failed" : "completed",
    startedAt: run.startedAt.toISOString(),
    finishedAt: finishedAt.toISOString(),
    durationMs: Date.now() - startedMs,
    ...totals,
    timeBudgetExhausted,
    deliverySkipped,
    ...(error ? { error } : {}),
  }
  log.info("run.finished", { ...summary })
  return summary
}

function dueCondition(now: Date, onlyIds?: string[]) {
  return and(
    eq(monitoredDomains.enabled, true),
    lte(monitoredDomains.nextCheckAt, now),
    or(isNull(monitoredDomains.leaseExpiresAt), lt(monitoredDomains.leaseExpiresAt, now)),
    onlyIds?.length ? inArray(monitoredDomains.id, onlyIds) : undefined,
  )
}

async function countDue(db: Db, now: Date, onlyIds?: string[]): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(monitoredDomains)
    .where(dueCondition(now, onlyIds))
  return Number(row?.n ?? 0)
}

export async function claimDomains(
  db: Db,
  args: { runId: string; limit: number; now: Date; leaseMs: number; onlyIds?: string[] },
): Promise<MonitoredDomain[]> {
  const due = db
    .select({ id: monitoredDomains.id })
    .from(monitoredDomains)
    .where(dueCondition(args.now, args.onlyIds))
    .orderBy(asc(monitoredDomains.nextCheckAt))
    .limit(args.limit)
    .for("update", { skipLocked: true })

  return db
    .update(monitoredDomains)
    .set({
      leaseOwner: args.runId,
      leaseExpiresAt: new Date(args.now.getTime() + args.leaseMs),
    })
    .where(inArray(monitoredDomains.id, due))
    .returning()
}

async function checkDomain(
  db: Db,
  domain: MonitoredDomain,
  ctx: { runId: string; config: MonitorConfig; inspect: InspectFn; now: () => Date; log: Logger },
): Promise<{ ok: boolean; queued: number }> {
  const log = ctx.log.child({ domainId: domain.id, hostname: domain.hostname })
  let result: InspectResult
  try {
    result = await ctx.inspect(domain.hostname, domain.port, ctx.config.checkTimeoutMs)
  } catch (err) {
    // Inspection should never throw, but a bug must not kill the whole run.
    result = {
      ok: false,
      hostname: domain.hostname,
      port: domain.port,
      code: "TLS_ERROR",
      message: err instanceof Error ? err.message : "Unexpected inspection error",
      durationMs: 0,
    }
  }
  const now = ctx.now()
  const thresholds = domain.notifyThresholds?.length ? domain.notifyThresholds : ctx.config.thresholds
  const ours = and(eq(monitoredDomains.id, domain.id), eq(monitoredDomains.leaseOwner, ctx.runId))

  if (!result.ok) {
    // A monitoring failure is NOT a certificate verdict: keep the last known
    // certificate data untouched and only record the error.
    const retryMinutes = Math.min(ctx.config.errorRetryMinutes, domain.checkIntervalMinutes)
    const updated = await db
      .update(monitoredDomains)
      .set({
        status: "error",
        lastCheckedAt: now,
        lastErrorCode: result.code,
        lastError: result.message,
        lastErrorAt: now,
        consecutiveFailures: sql`${monitoredDomains.consecutiveFailures} + 1`,
        nextCheckAt: new Date(now.getTime() + retryMinutes * 60_000),
        leaseOwner: null,
        leaseExpiresAt: null,
        updatedAt: now,
      })
      .where(ours)
      .returning({ id: monitoredDomains.id })
    if (!updated.length) {
      log.warn("check.lease_lost", { reason: "lease expired or taken by another run; result discarded" })
      return { ok: false, queued: 0 }
    }
    await db.insert(checkResults).values({
      domainId: domain.id,
      runId: ctx.runId,
      checkedAt: now,
      durationMs: result.durationMs,
      outcome: "error",
      status: "error",
      ipAddress: result.ipAddress ?? null,
      errorCode: result.code,
      error: result.message,
    })
    log.warn("check.error", { code: result.code, error: result.message, durationMs: result.durationMs })
    return { ok: false, queued: 0 }
  }

  const cert = result.certificate
  const daysRemaining = daysUntil(cert.validTo, now)
  const expiringWindow = Math.max(0, ...thresholds)
  const status = statusFor({
    daysRemaining,
    chainTrusted: result.chainTrusted,
    hostnameMatch: result.hostnameMatch,
    notYetValid: cert.validFrom.getTime() > now.getTime(),
    expiringWindowDays: expiringWindow,
  })

  const updated = await db
    .update(monitoredDomains)
    .set({
      status,
      issuer: cert.issuer,
      subject: cert.subject,
      fingerprintSha256: cert.fingerprintSha256,
      serialNumber: cert.serialNumber,
      validFrom: cert.validFrom,
      validTo: cert.validTo,
      daysRemaining,
      hostnameMatch: result.hostnameMatch,
      chainTrusted: result.chainTrusted,
      tlsVersion: result.tlsVersion,
      ipAddress: result.ipAddress,
      lastCheckedAt: now,
      lastSuccessAt: now,
      lastErrorCode: null,
      lastError: null,
      consecutiveFailures: 0,
      nextCheckAt: new Date(now.getTime() + domain.checkIntervalMinutes * 60_000),
      leaseOwner: null,
      leaseExpiresAt: null,
      updatedAt: now,
    })
    .where(ours)
    .returning({ id: monitoredDomains.id })
  if (!updated.length) {
    log.warn("check.lease_lost", { reason: "lease expired or taken by another run; result discarded" })
    return { ok: true, queued: 0 }
  }

  await db.insert(checkResults).values({
    domainId: domain.id,
    runId: ctx.runId,
    checkedAt: now,
    durationMs: result.durationMs,
    outcome: "success",
    status,
    fingerprintSha256: cert.fingerprintSha256,
    validTo: cert.validTo,
    daysRemaining,
    ipAddress: result.ipAddress,
    // A successful check can still carry a warning: the domain's servers disagree.
    errorCode: result.serverWarning ? SERVER_MISMATCH : null,
    error: result.serverWarning ?? null,
  })
  if (result.serverWarning) log.warn("check.server_mismatch", { warning: result.serverWarning })

  const renewed = Boolean(domain.fingerprintSha256 && domain.fingerprintSha256 !== cert.fingerprintSha256)
  log.info("check.success", {
    status,
    daysRemaining,
    issuer: cert.issuer,
    fingerprint: cert.fingerprintSha256,
    renewed,
    durationMs: result.durationMs,
  })

  let queued = 0
  const threshold = currentThreshold(daysRemaining, thresholds)
  if (domain.notifyEnabled && threshold !== null) {
    const rows = await queueExpiryNotifications(db, {
      domain,
      thresholdDays: threshold,
      certFingerprint: cert.fingerprintSha256,
      certValidTo: cert.validTo,
      issuer: cert.issuer,
      daysRemaining,
      runId: ctx.runId,
      maxAttempts: ctx.config.notifyMaxAttempts,
      now,
    })
    queued = rows.length
    if (queued) log.info("notification.queued", { thresholdDays: threshold, count: queued })
  }
  return { ok: true, queued }
}
