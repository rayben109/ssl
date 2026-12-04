/**
 * Expiry notification queue + delivery.
 *
 * Duplicate prevention is enforced by the database, not by application logic:
 * - Queueing inserts with ON CONFLICT DO NOTHING against the unique key
 *   (domain, certificate fingerprint, threshold, recipient). A threshold can
 *   therefore fire at most once per certificate per recipient, and a renewed
 *   certificate (new fingerprint) automatically starts a fresh cycle.
 * - Delivery claims rows with an atomic UPDATE ... FOR UPDATE SKIP LOCKED and
 *   moves them to "sending" under a lease, so concurrent runs never pick up the
 *   same notification.
 */
import { and, asc, eq, inArray, isNotNull, lt, lte, or, sql } from "drizzle-orm"
import type { Db } from "@/lib/db/client"
import {
  domainRecipients,
  notificationAttempts,
  notifications,
  type MonitoredDomain,
  type Notification,
} from "@/lib/db/schema"
import type { Mailer } from "@/lib/email/mailer"
import { renderExpiryEmail } from "@/lib/email/templates"
import type { MonitorConfig } from "./config"
import type { Logger } from "./logger"
import { severityFor } from "./thresholds"

export async function queueExpiryNotifications(
  db: Db,
  args: {
    domain: MonitoredDomain
    thresholdDays: number
    certFingerprint: string
    certValidTo: Date
    issuer: string | null
    daysRemaining: number
    runId: string
    maxAttempts: number
    now: Date
  },
): Promise<Notification[]> {
  const recipients = await db
    .select({ email: domainRecipients.email })
    .from(domainRecipients)
    .where(eq(domainRecipients.domainId, args.domain.id))
  if (!recipients.length) return []

  return db
    .insert(notifications)
    .values(
      recipients.map(({ email }) => ({
        domainId: args.domain.id,
        recipient: email,
        thresholdDays: args.thresholdDays,
        severity: severityFor(args.thresholdDays),
        certFingerprint: args.certFingerprint,
        certValidTo: args.certValidTo,
        hostname: args.domain.hostname,
        issuer: args.issuer,
        daysRemaining: Math.max(0, args.daysRemaining),
        status: "pending" as const,
        maxAttempts: args.maxAttempts,
        nextAttemptAt: args.now,
        queuedByRun: args.runId,
        createdAt: args.now,
        updatedAt: args.now,
      })),
    )
    .onConflictDoNothing({
      target: [
        notifications.domainId,
        notifications.certFingerprint,
        notifications.thresholdDays,
        notifications.recipient,
      ],
    })
    .returning()
}

/** Atomically claim up to `limit` notifications that are due for a (re)send. */
export async function claimNotifications(
  db: Db,
  args: { runId: string; limit: number; now: Date; leaseMs: number },
): Promise<Notification[]> {
  const { now } = args
  const due = db
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        lt(notifications.attempts, notifications.maxAttempts),
        or(
          and(eq(notifications.status, "pending"), lte(notifications.nextAttemptAt, now)),
          and(
            eq(notifications.status, "failed"),
            isNotNull(notifications.nextAttemptAt),
            lte(notifications.nextAttemptAt, now),
          ),
          // A previous run died mid-send; its lease has expired.
          and(eq(notifications.status, "sending"), lt(notifications.leaseExpiresAt, now)),
        ),
      ),
    )
    .orderBy(asc(notifications.createdAt))
    .limit(args.limit)
    .for("update", { skipLocked: true })

  return db
    .update(notifications)
    .set({
      status: "sending",
      leaseOwner: args.runId,
      leaseExpiresAt: new Date(now.getTime() + args.leaseMs),
      attempts: sql`${notifications.attempts} + 1`,
      lastAttemptAt: now,
      updatedAt: now,
    })
    .where(inArray(notifications.id, due))
    .returning()
}

/** Sending rows whose lease expired after the final attempt: outcome unknown, stop retrying. */
export async function abandonStuckNotifications(db: Db, now: Date): Promise<number> {
  const rows = await db
    .update(notifications)
    .set({
      status: "failed",
      nextAttemptAt: null,
      leaseOwner: null,
      leaseExpiresAt: null,
      lastError: "Send did not complete before its lease expired (outcome unknown); no attempts left",
      updatedAt: now,
    })
    .where(
      and(
        eq(notifications.status, "sending"),
        lt(notifications.leaseExpiresAt, now),
        sql`${notifications.attempts} >= ${notifications.maxAttempts}`,
      ),
    )
    .returning({ id: notifications.id })
  return rows.length
}

export function retryDelayMs(attempt: number, baseMinutes: number): number {
  // attempt 1 -> base, 2 -> 2x, 3 -> 4x ... capped at 24h
  return Math.min(24 * 60, baseMinutes * 2 ** Math.max(0, attempt - 1)) * 60_000
}

export interface DeliveryStats {
  sent: number
  failed: number
  retryScheduled: number
}

export async function deliverNotifications(
  db: Db,
  args: {
    mailer: Mailer
    runId: string
    config: MonitorConfig
    now: () => Date
    log: Logger
    deadline: number
  },
): Promise<DeliveryStats> {
  const stats: DeliveryStats = { sent: 0, failed: 0, retryScheduled: 0 }
  await abandonStuckNotifications(db, args.now())

  while (Date.now() < args.deadline) {
    const batch = await claimNotifications(db, {
      runId: args.runId,
      limit: args.config.notifyBatchSize,
      now: args.now(),
      leaseMs: args.config.leaseMs,
    })
    if (!batch.length) break

    // Sequential on purpose: SMTP providers throttle bursts.
    for (const n of batch) {
      if (Date.now() >= args.deadline) {
        // Hand the claim back untouched so the next run picks it up immediately.
        await db
          .update(notifications)
          .set({
            status: n.attempts > 1 ? "failed" : "pending",
            attempts: sql`${notifications.attempts} - 1`,
            leaseOwner: null,
            leaseExpiresAt: null,
            nextAttemptAt: args.now(),
          })
          .where(and(eq(notifications.id, n.id), eq(notifications.leaseOwner, args.runId)))
        continue
      }
      const outcome = await sendOne(db, n, args)
      stats[outcome]++
    }
  }
  return stats
}

async function sendOne(
  db: Db,
  n: Notification,
  args: { mailer: Mailer; runId: string; config: MonitorConfig; now: () => Date; log: Logger },
): Promise<keyof DeliveryStats> {
  const started = args.now()
  const email = renderExpiryEmail({
    hostname: n.hostname,
    issuer: n.issuer,
    validTo: n.certValidTo,
    daysRemaining: n.daysRemaining,
    thresholdDays: n.thresholdDays,
    severity: n.severity,
  })
  const log = args.log.child({ notificationId: n.id, domainId: n.domainId, attempt: n.attempts })

  log.info("notification.send_attempt", {
    hostname: n.hostname,
    thresholdDays: n.thresholdDays,
    recipient: maskEmail(n.recipient),
  })

  const result = await args.mailer.send({ to: n.recipient, ...email })
  const finished = args.now()
  const ownedByUs = and(
    eq(notifications.id, n.id),
    eq(notifications.leaseOwner, args.runId),
    eq(notifications.status, "sending"),
  )

  if (result.ok) {
    await db
      .update(notifications)
      .set({
        status: "sent",
        sentAt: finished,
        providerMessageId: result.messageId,
        providerResponse: truncate(result.response),
        lastError: null,
        nextAttemptAt: null,
        leaseOwner: null,
        leaseExpiresAt: null,
        updatedAt: finished,
      })
      .where(ownedByUs)
    await recordAttempt(db, n, args.runId, started, finished, { outcome: "sent", smtpResponse: result.response })
    log.info("notification.sent", { messageId: result.messageId })
    return "sent"
  }

  const exhausted = result.permanent || n.attempts >= n.maxAttempts
  const nextAttemptAt = exhausted
    ? null
    : new Date(finished.getTime() + retryDelayMs(n.attempts, args.config.notifyRetryBaseMinutes))

  await db
    .update(notifications)
    .set({
      status: "failed",
      lastError: truncate(result.error),
      providerResponse: truncate(result.response),
      nextAttemptAt,
      leaseOwner: null,
      leaseExpiresAt: null,
      updatedAt: finished,
    })
    .where(ownedByUs)
  await recordAttempt(db, n, args.runId, started, finished, {
    outcome: "failed",
    permanent: result.permanent,
    error: result.error,
    smtpResponse: result.response,
  })

  log.warn("notification.failed", {
    error: result.error,
    smtpResponseCode: result.responseCode,
    permanent: result.permanent,
    retryAt: nextAttemptAt?.toISOString() ?? null,
    attemptsLeft: Math.max(0, n.maxAttempts - n.attempts),
  })
  return exhausted ? "failed" : "retryScheduled"
}

async function recordAttempt(
  db: Db,
  n: Notification,
  runId: string,
  startedAt: Date,
  finishedAt: Date,
  r: { outcome: "sent" | "failed"; permanent?: boolean; error?: string; smtpResponse?: string },
) {
  await db.insert(notificationAttempts).values({
    notificationId: n.id,
    runId,
    attemptNumber: n.attempts,
    startedAt,
    finishedAt,
    outcome: r.outcome,
    permanent: r.permanent ?? false,
    error: truncate(r.error),
    smtpResponse: truncate(r.smtpResponse),
  })
}

function truncate(s: string | undefined | null, max = 1000): string | null {
  if (!s) return null
  return s.length > max ? `${s.slice(0, max)}…` : s
}

/** a***@example.com — enough to debug, without putting full addresses in logs. */
export function maskEmail(email: string): string {
  const [user, domain] = email.split("@")
  if (!domain) return "***"
  return `${user.slice(0, 1)}***@${domain}`
}
