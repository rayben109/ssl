/** Read models for the admin dashboard. */
import { desc, eq } from "drizzle-orm"
import type { Db } from "@/lib/db/client"
import { checkResults, monitoringRuns, notifications } from "@/lib/db/schema"

export async function recentRuns(db: Db, limit = 10) {
  return db.select().from(monitoringRuns).orderBy(desc(monitoringRuns.startedAt)).limit(limit)
}

export async function recentNotifications(db: Db, limit = 25) {
  return db
    .select({
      id: notifications.id,
      domainId: notifications.domainId,
      hostname: notifications.hostname,
      recipient: notifications.recipient,
      thresholdDays: notifications.thresholdDays,
      severity: notifications.severity,
      status: notifications.status,
      attempts: notifications.attempts,
      lastError: notifications.lastError,
      sentAt: notifications.sentAt,
      createdAt: notifications.createdAt,
    })
    .from(notifications)
    .orderBy(desc(notifications.createdAt))
    .limit(limit)
}

export async function domainChecks(db: Db, domainId: string, limit = 20) {
  return db
    .select()
    .from(checkResults)
    .where(eq(checkResults.domainId, domainId))
    .orderBy(desc(checkResults.checkedAt))
    .limit(limit)
}

export async function domainNotifications(db: Db, domainId: string, limit = 25) {
  return db
    .select()
    .from(notifications)
    .where(eq(notifications.domainId, domainId))
    .orderBy(desc(notifications.createdAt))
    .limit(limit)
}
