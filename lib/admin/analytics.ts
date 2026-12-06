/**
 * Platform analytics for the admin overview. All days are UTC calendar days,
 * matching user_activity_days.
 */
import { and, count, countDistinct, eq, gte, isNotNull, lt, sql } from "drizzle-orm"
import type { Db } from "@/lib/db/client"
import { monitoredDomains, notifications, usageEvents, userActivityDays, users } from "@/lib/db/schema"

const DAY = 86_400_000

export const utcDay = (d: Date) => d.toISOString().slice(0, 10)
export const startOfUtcDay = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))

export type DailyPoint = { day: string; value: number }
export type MonthlyPoint = { month: string; value: number }

/** Last `days` UTC days ending today, oldest first, zero-filled. */
export function fillDays(rows: { day: string; n: number }[], days: number, now: Date): DailyPoint[] {
  const byDay = new Map(rows.map((r) => [r.day, Number(r.n)]))
  const today = startOfUtcDay(now).getTime()
  return Array.from({ length: days }, (_, i) => {
    const day = utcDay(new Date(today - (days - 1 - i) * DAY))
    return { day, value: byDay.get(day) ?? 0 }
  })
}

const dayOf = (col: unknown) => sql<string>`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD')`

async function dailyCreated(db: Db, table: typeof users | typeof usageEvents, since: Date, where?: ReturnType<typeof eq>) {
  const d = dayOf(table.createdAt)
  return db
    .select({ day: d, n: count() })
    .from(table)
    .where(where ? and(gte(table.createdAt, since), where) : gte(table.createdAt, since))
    .groupBy(d)
}

async function scalar(q: Promise<{ n: number }[]>): Promise<number> {
  const [row] = await q
  return Number(row?.n ?? 0)
}

/** Distinct active users on [from, to) UTC days. */
function activeBetween(db: Db, from: string, to?: string) {
  return scalar(
    db
      .select({ n: countDistinct(userActivityDays.userId) })
      .from(userActivityDays)
      .where(to ? and(gte(userActivityDays.day, from), lt(userActivityDays.day, to)) : gte(userActivityDays.day, from)),
  )
}

export async function platformStats(db: Db, now = new Date(), days = 30) {
  const today = startOfUtcDay(now)
  const since = new Date(today.getTime() - (days - 1) * DAY)
  const prevSince = new Date(since.getTime() - days * DAY)
  const d = (offset: number) => utcDay(new Date(today.getTime() - offset * DAY))

  // Calendar months, oldest first: current month and the five before it.
  const months = Array.from({ length: 6 }, (_, i) => {
    const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - (5 - i), 1))
    const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1))
    return { month: utcDay(start).slice(0, 7), from: utcDay(start), to: utcDay(end) }
  })

  const [
    totalUsers,
    newUsers,
    newUsersPrev,
    dau,
    wau,
    mau,
    mauPrev,
    monthly,
    domainsTotal,
    domainsCustomer,
    domainsActive,
    activatedUsers,
    certsAllTime,
    certs30,
    certsSignedIn30,
    checks30,
    alertsSent30,
    alertsFailed30,
    signupsDaily,
    activeDaily,
    certsDaily,
    checksDaily,
  ] = await Promise.all([
    scalar(db.select({ n: count() }).from(users)),
    scalar(db.select({ n: count() }).from(users).where(gte(users.createdAt, since))),
    scalar(db.select({ n: count() }).from(users).where(and(gte(users.createdAt, prevSince), lt(users.createdAt, since)))),
    activeBetween(db, d(0)),
    activeBetween(db, d(6)),
    activeBetween(db, d(days - 1)),
    activeBetween(db, d(2 * days - 1), d(days - 1)),
    Promise.all(months.map((m) => activeBetween(db, m.from, m.to))),
    scalar(db.select({ n: count() }).from(monitoredDomains)),
    scalar(db.select({ n: count() }).from(monitoredDomains).where(isNotNull(monitoredDomains.ownerId))),
    scalar(db.select({ n: count() }).from(monitoredDomains).where(eq(monitoredDomains.enabled, true))),
    scalar(
      db
        .select({ n: countDistinct(users.id) })
        .from(users)
        .innerJoin(monitoredDomains, eq(monitoredDomains.ownerId, sql`${users.id}::text`)),
    ),
    scalar(db.select({ n: count() }).from(usageEvents).where(eq(usageEvents.type, "certificate_issued"))),
    scalar(db.select({ n: count() }).from(usageEvents).where(and(eq(usageEvents.type, "certificate_issued"), gte(usageEvents.createdAt, since)))),
    scalar(
      db
        .select({ n: count() })
        .from(usageEvents)
        .where(and(eq(usageEvents.type, "certificate_issued"), gte(usageEvents.createdAt, since), isNotNull(usageEvents.userId))),
    ),
    scalar(db.select({ n: count() }).from(usageEvents).where(and(eq(usageEvents.type, "ssl_check"), gte(usageEvents.createdAt, since)))),
    scalar(db.select({ n: count() }).from(notifications).where(and(eq(notifications.status, "sent"), gte(notifications.createdAt, since)))),
    scalar(db.select({ n: count() }).from(notifications).where(and(eq(notifications.status, "failed"), gte(notifications.createdAt, since)))),
    dailyCreated(db, users, since),
    db
      .select({ day: userActivityDays.day, n: countDistinct(userActivityDays.userId) })
      .from(userActivityDays)
      .where(gte(userActivityDays.day, utcDay(since)))
      .groupBy(userActivityDays.day),
    dailyCreated(db, usageEvents, since, eq(usageEvents.type, "certificate_issued")),
    dailyCreated(db, usageEvents, since, eq(usageEvents.type, "ssl_check")),
  ])

  return {
    days,
    users: { total: totalUsers, new: newUsers, newPrev: newUsersPrev, dau, wau, mau, mauPrev, activated: activatedUsers },
    monthlyActive: months.map((m, i) => ({ month: m.month, value: monthly[i] })) as MonthlyPoint[],
    domains: { total: domainsTotal, customer: domainsCustomer, platform: domainsTotal - domainsCustomer, active: domainsActive },
    usage: { certsAllTime, certs: certs30, certsSignedIn: certsSignedIn30, checks: checks30 },
    alerts: { sent: alertsSent30, failed: alertsFailed30 },
    daily: {
      signups: fillDays(signupsDaily, days, now),
      active: fillDays(activeDaily, days, now),
      certificates: fillDays(certsDaily, days, now),
      checks: fillDays(checksDaily, days, now),
    },
  }
}

export type PlatformStats = Awaited<ReturnType<typeof platformStats>>

/** Customers for the admin Users page, newest first, with their domain and certificate counts. */
export async function listUsersWithStats(db: Db, limit = 200) {
  const domainCounts = db
    .select({ ownerId: monitoredDomains.ownerId, n: count().as("domain_count") })
    .from(monitoredDomains)
    .where(isNotNull(monitoredDomains.ownerId))
    .groupBy(monitoredDomains.ownerId)
    .as("dc")
  const certCounts = db
    .select({ userId: usageEvents.userId, n: count().as("cert_count") })
    .from(usageEvents)
    .where(eq(usageEvents.type, "certificate_issued"))
    .groupBy(usageEvents.userId)
    .as("cc")
  return db
    .select({
      id: users.id,
      email: users.email,
      createdAt: users.createdAt,
      lastSeenAt: users.lastSeenAt,
      disabled: users.disabled,
      domainLimit: users.domainLimit,
      domains: sql<number>`coalesce(${domainCounts.n}, 0)`.mapWith(Number),
      certificates: sql<number>`coalesce(${certCounts.n}, 0)`.mapWith(Number),
    })
    .from(users)
    .leftJoin(domainCounts, eq(domainCounts.ownerId, sql`${users.id}::text`))
    .leftJoin(certCounts, eq(certCounts.userId, users.id))
    .orderBy(sql`${users.createdAt} desc`)
    .limit(limit)
}
