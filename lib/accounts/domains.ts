/**
 * Domain management scoped to one customer. Every function takes the user and
 * only ever touches domains whose owner_id is that user's id.
 */
import { and, count, eq } from "drizzle-orm"
import type { Db } from "@/lib/db/client"
import { monitoredDomains, type User, users } from "@/lib/db/schema"
import { type DomainInput, type DomainWithRecipients, ValidationError, addDomain, getDomain, listDomains, markDue, removeDomain, updateDomain } from "@/lib/monitoring/registry"
import { deleteAllSessions } from "./auth"

export const MAX_USER_RECIPIENTS = 5
/** Customers can't check more often than hourly. */
export const MIN_USER_INTERVAL_MINUTES = 60
/** Minimum gap between manual "check now" requests for one domain. */
export const CHECK_NOW_COOLDOWN_MS = 60 * 1000

export function defaultDomainLimit(env: Record<string, string | undefined> = process.env): number {
  const n = Number(env.FREE_DOMAIN_LIMIT)
  return Number.isInteger(n) && n >= 0 ? n : 5
}

export const domainLimitFor = (user: Pick<User, "domainLimit">) => user.domainLimit ?? defaultDomainLimit()

export async function countUserDomains(db: Db, userId: string): Promise<number> {
  const [{ n }] = await db.select({ n: count() }).from(monitoredDomains).where(eq(monitoredDomains.ownerId, userId))
  return n
}

export function listUserDomains(db: Db, userId: string): Promise<DomainWithRecipients[]> {
  return listDomains(db, { ownerId: userId })
}

/** The domain if this user owns it, otherwise null (never reveals other users' domains). */
export async function getUserDomain(db: Db, userId: string, id: string): Promise<DomainWithRecipients | null> {
  const domain = await getDomain(db, id)
  return domain && domain.ownerId === userId ? domain : null
}

function checkRecipients(list: string[] | undefined) {
  if (list && list.length > MAX_USER_RECIPIENTS) {
    throw new ValidationError(`At most ${MAX_USER_RECIPIENTS} alert emails per domain.`)
  }
}

function checkInterval(minutes: number | undefined) {
  if (minutes !== undefined && minutes < MIN_USER_INTERVAL_MINUTES) {
    throw new ValidationError(`Checks can run at most every ${MIN_USER_INTERVAL_MINUTES} minutes.`)
  }
}

export async function addUserDomain(
  db: Db,
  user: Pick<User, "id" | "email" | "domainLimit">,
  input: Pick<DomainInput, "hostname" | "port" | "label" | "recipients">,
): Promise<DomainWithRecipients> {
  const limit = domainLimitFor(user)
  if ((await countUserDomains(db, user.id)) >= limit) {
    throw new ValidationError(
      limit === 0 ? "Your account can't add domains. Contact support." : `Your plan includes ${limit} domain${limit === 1 ? "" : "s"}. Remove one to add another.`,
    )
  }
  // Alerts go to the account email unless the user lists other addresses.
  const recipients = input.recipients?.length ? input.recipients : [user.email]
  checkRecipients(recipients)
  return addDomain(db, { ...input, recipients, ownerId: user.id })
}

export async function updateUserDomain(
  db: Db,
  userId: string,
  id: string,
  patch: Parameters<typeof updateDomain>[2],
): Promise<DomainWithRecipients | null> {
  if (!(await getUserDomain(db, userId, id))) return null
  checkRecipients(patch.recipients)
  checkInterval(patch.checkIntervalMinutes)
  return updateDomain(db, id, patch)
}

export async function removeUserDomain(db: Db, userId: string, id: string): Promise<boolean> {
  if (!(await getUserDomain(db, userId, id))) return false
  return removeDomain(db, id)
}

/** Makes the domain due for an immediate check. Throws if it was checked moments ago. */
export async function markUserDomainDue(db: Db, userId: string, id: string, now = new Date()): Promise<boolean> {
  const domain = await getUserDomain(db, userId, id)
  if (!domain) return false
  if (domain.lastCheckedAt && now.getTime() - domain.lastCheckedAt.getTime() < CHECK_NOW_COOLDOWN_MS) {
    throw new ValidationError("This domain was checked less than a minute ago.")
  }
  return markDue(db, id, now)
}

/** Deletes the account, its domains (with their history) and its sessions. Usage events are kept anonymously. */
export async function deleteAccount(db: Db, userId: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.delete(monitoredDomains).where(eq(monitoredDomains.ownerId, userId))
    await tx.delete(users).where(eq(users.id, userId))
  })
  await deleteAllSessions(db, userId)
}

export async function setUserDisabled(db: Db, userId: string, disabled: boolean): Promise<boolean> {
  const rows = await db.update(users).set({ disabled, updatedAt: new Date() }).where(eq(users.id, userId)).returning({ id: users.id })
  if (disabled) await deleteAllSessions(db, userId)
  return rows.length > 0
}

export async function setUserDomainLimit(db: Db, userId: string, limit: number | null): Promise<boolean> {
  if (limit !== null && (!Number.isInteger(limit) || limit < 0 || limit > 1000)) {
    throw new ValidationError("Domain limit must be a whole number from 0 to 1000, or empty for the default.")
  }
  const rows = await db
    .update(users)
    .set({ domainLimit: limit, updatedAt: new Date() })
    .where(and(eq(users.id, userId)))
    .returning({ id: users.id })
  return rows.length > 0
}
