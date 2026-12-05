/** Read models for the admin dashboard. */
import { desc, eq, inArray } from "drizzle-orm"
import type { Db } from "@/lib/db/client"
import { UUID } from "@/lib/monitoring/form"
import { checkResults, monitoringRuns, notifications, users } from "@/lib/db/schema"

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

/** The owner's email for a customer domain, or null for platform domains. */
export async function domainOwner(db: Db, ownerId: string | null): Promise<string | null> {
  if (!ownerId || !UUID.test(ownerId)) return null
  const [row] = await db.select({ email: users.email }).from(users).where(eq(users.id, ownerId))
  return row?.email ?? null
}

/** domain id -> owner email, for customer-owned domains in the list. */
export async function domainOwners(db: Db, domains: { id: string; ownerId: string | null }[]): Promise<Record<string, string>> {
  const ids = [...new Set(domains.map((d) => d.ownerId).filter((x): x is string => Boolean(x) && UUID.test(x!)))]
  if (!ids.length) return {}
  const rows = await db.select({ id: users.id, email: users.email }).from(users).where(inArray(users.id, ids))
  const byId = new Map(rows.map((r) => [r.id, r.email]))
  const out: Record<string, string> = {}
  for (const d of domains) {
    const email = d.ownerId ? byId.get(d.ownerId) : undefined
    if (email) out[d.id] = email
  }
  return out
}
