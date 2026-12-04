import { desc, sql } from "drizzle-orm"
import type { Db } from "@/lib/db/client"
import { monitoredDomains, monitoringRuns, notifications } from "@/lib/db/schema"
import type { Mailer } from "@/lib/email/mailer"

export interface HealthReport {
  status: "ok" | "degraded" | "unavailable"
  checkedAt: string
  components: {
    database: { configured: boolean; reachable: boolean; schemaReady: boolean; error?: string }
    smtp: { configured: boolean; verified?: boolean; error?: string }
    scheduler: { cronSecretConfigured: boolean; lastRunAt: string | null; lastRunStatus: string | null; stale: boolean }
  }
  details?: {
    lastRun: Record<string, unknown> | null
    domainsByStatus: Record<string, number>
    notificationsByStatus: Record<string, number>
  }
}

/** A run older than this means the scheduler probably isn't firing. */
const STALE_AFTER_MS = 26 * 60 * 60 * 1000

export async function getHealth(args: {
  db: Db | null
  smtpConfigured: boolean
  cronSecretConfigured: boolean
  /** Pass a mailer to actively verify SMTP (detailed checks only). */
  verifyMailer?: Mailer | null
  detailed?: boolean
  now?: Date
}): Promise<HealthReport> {
  const now = args.now ?? new Date()
  const report: HealthReport = {
    status: "ok",
    checkedAt: now.toISOString(),
    components: {
      database: { configured: Boolean(args.db), reachable: false, schemaReady: false },
      smtp: { configured: args.smtpConfigured },
      scheduler: { cronSecretConfigured: args.cronSecretConfigured, lastRunAt: null, lastRunStatus: null, stale: true },
    },
  }

  if (args.db) {
    try {
      await args.db.execute(sql`select 1`)
      report.components.database.reachable = true
      const [last] = await args.db.select().from(monitoringRuns).orderBy(desc(monitoringRuns.startedAt)).limit(1)
      report.components.database.schemaReady = true
      if (last) {
        report.components.scheduler.lastRunAt = last.startedAt.toISOString()
        report.components.scheduler.lastRunStatus = last.status
        report.components.scheduler.stale = now.getTime() - last.startedAt.getTime() > STALE_AFTER_MS
      }
      if (args.detailed) {
        const domains = await args.db
          .select({ status: monitoredDomains.status, n: sql<number>`count(*)::int` })
          .from(monitoredDomains)
          .groupBy(monitoredDomains.status)
        const notes = await args.db
          .select({ status: notifications.status, n: sql<number>`count(*)::int` })
          .from(notifications)
          .groupBy(notifications.status)
        report.details = {
          lastRun: last ? { ...last } : null,
          domainsByStatus: Object.fromEntries(domains.map((d) => [d.status, Number(d.n)])),
          notificationsByStatus: Object.fromEntries(notes.map((d) => [d.status, Number(d.n)])),
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      // "relation ... does not exist" = reachable but migrations not applied
      if (report.components.database.reachable) {
        report.components.database.error = "Schema not migrated — run `npm run db:migrate`"
      } else {
        report.components.database.error = "Database unreachable"
      }
      if (args.detailed) report.components.database.error += ` (${msg})`
    }
  }

  if (args.verifyMailer) {
    try {
      await args.verifyMailer.verify()
      report.components.smtp.verified = true
    } catch (err) {
      report.components.smtp.verified = false
      report.components.smtp.error = err instanceof Error ? err.message : "SMTP verification failed"
    }
  }

  const { database, smtp, scheduler } = report.components
  if (!database.configured || !database.reachable || !database.schemaReady) {
    report.status = "unavailable"
  } else if (!smtp.configured || smtp.verified === false || !scheduler.cronSecretConfigured || scheduler.stale) {
    report.status = "degraded"
  }
  return report
}
