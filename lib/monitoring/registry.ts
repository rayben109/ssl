/** CRUD for monitored domains and their notification recipients. */
import { and, asc, eq, inArray, isNull, type SQL } from "drizzle-orm"
import type { Db } from "@/lib/db/client"
import { domainRecipients, monitoredDomains, type MonitoredDomain } from "@/lib/db/schema"
import { isValidDomain, isValidEmail, normalizeDomain } from "@/lib/domain"
import { getMonitorConfig, parseThresholds } from "./config"

export class ValidationError extends Error {}

export interface DomainInput {
  hostname: string
  port?: number
  ownerId?: string | null
  label?: string | null
  recipients?: string[]
  notifyEnabled?: boolean
  /** e.g. [30, 7, 1, 0]. Omit/null to use the global NOTIFY_THRESHOLDS. */
  notifyThresholds?: number[] | null
  checkIntervalMinutes?: number
  enabled?: boolean
}

export type DomainWithRecipients = MonitoredDomain & { recipients: string[] }

const MAX_RECIPIENTS = 10

function cleanRecipients(list: unknown): string[] {
  if (list === undefined) return []
  if (!Array.isArray(list)) throw new ValidationError("recipients must be an array of email addresses")
  const emails = [...new Set(list.map((e) => String(e).trim().toLowerCase()).filter(Boolean))]
  const bad = emails.find((e) => !isValidEmail(e))
  if (bad) throw new ValidationError(`Invalid email address: ${bad}`)
  if (emails.length > MAX_RECIPIENTS) throw new ValidationError(`At most ${MAX_RECIPIENTS} recipients per domain`)
  return emails
}

function cleanThresholds(value: unknown): number[] | null {
  if (value === undefined || value === null) return null
  if (!Array.isArray(value) || value.some((v) => !Number.isInteger(v) || v < 0 || v > 365)) {
    throw new ValidationError("notifyThresholds must be whole numbers of days between 0 and 365 (0 = expired)")
  }
  return parseThresholds(value.join(","))
}

function cleanPort(port: unknown): number {
  if (port === undefined || port === null) return 443
  const n = Number(port)
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new ValidationError("port must be 1-65535")
  return n
}

function cleanInterval(v: unknown): number | undefined {
  if (v === undefined) return undefined
  const n = Number(v)
  if (!Number.isInteger(n) || n < 5 || n > 60 * 24 * 7) {
    throw new ValidationError("checkIntervalMinutes must be between 5 and 10080")
  }
  return n
}

function ownerFilter(ownerId: string | null | undefined): SQL {
  return ownerId ? eq(monitoredDomains.ownerId, ownerId) : isNull(monitoredDomains.ownerId)
}

export async function addDomain(db: Db, input: DomainInput): Promise<DomainWithRecipients> {
  const hostname = normalizeDomain(input.hostname ?? "")
  if (!isValidDomain(hostname)) throw new ValidationError("Invalid hostname")
  const port = cleanPort(input.port)
  const recipients = cleanRecipients(input.recipients)
  const notifyThresholds = cleanThresholds(input.notifyThresholds)
  const checkIntervalMinutes =
    cleanInterval(input.checkIntervalMinutes) ?? getMonitorConfig().defaultIntervalMinutes
  const ownerId = input.ownerId?.trim() || null

  return db.transaction(async (tx) => {
    const existing = await tx
      .select({ id: monitoredDomains.id })
      .from(monitoredDomains)
      .where(and(ownerFilter(ownerId), eq(monitoredDomains.hostname, hostname), eq(monitoredDomains.port, port)))
    if (existing.length) throw new ValidationError(`${hostname}:${port} is already monitored`)

    const [row] = await tx
      .insert(monitoredDomains)
      .values({
        hostname,
        port,
        ownerId,
        label: input.label?.trim() || null,
        notifyEnabled: input.notifyEnabled ?? true,
        notifyThresholds,
        enabled: input.enabled ?? true,
        checkIntervalMinutes,
      })
      .returning()

    if (recipients.length) {
      await tx.insert(domainRecipients).values(recipients.map((email) => ({ domainId: row.id, email })))
    }
    return { ...row, recipients }
  })
}

export async function getRecipients(db: Db, domainId: string): Promise<string[]> {
  const rows = await db
    .select({ email: domainRecipients.email })
    .from(domainRecipients)
    .where(eq(domainRecipients.domainId, domainId))
    .orderBy(asc(domainRecipients.email))
  return rows.map((r) => r.email)
}

export async function getDomain(db: Db, id: string): Promise<DomainWithRecipients | null> {
  const [row] = await db.select().from(monitoredDomains).where(eq(monitoredDomains.id, id))
  if (!row) return null
  return { ...row, recipients: await getRecipients(db, id) }
}

export async function listDomains(db: Db, opts: { ownerId?: string | null } = {}): Promise<DomainWithRecipients[]> {
  const rows = await db
    .select()
    .from(monitoredDomains)
    .where(opts.ownerId === undefined ? undefined : ownerFilter(opts.ownerId))
    .orderBy(asc(monitoredDomains.hostname))
  if (!rows.length) return []
  const recipients = await db
    .select()
    .from(domainRecipients)
    .where(inArray(domainRecipients.domainId, rows.map((r) => r.id)))
  return rows.map((r) => ({
    ...r,
    recipients: recipients.filter((x) => x.domainId === r.id).map((x) => x.email).sort(),
  }))
}

export async function updateDomain(
  db: Db,
  id: string,
  patch: Partial<Pick<DomainInput, "label" | "recipients" | "notifyEnabled" | "notifyThresholds" | "checkIntervalMinutes" | "enabled">>,
): Promise<DomainWithRecipients | null> {
  const recipients = patch.recipients === undefined ? undefined : cleanRecipients(patch.recipients)
  const set: Partial<typeof monitoredDomains.$inferInsert> = { updatedAt: new Date() }
  if (patch.label !== undefined) set.label = patch.label?.trim() || null
  if (patch.notifyEnabled !== undefined) set.notifyEnabled = Boolean(patch.notifyEnabled)
  if (patch.enabled !== undefined) set.enabled = Boolean(patch.enabled)
  if (patch.notifyThresholds !== undefined) set.notifyThresholds = cleanThresholds(patch.notifyThresholds)
  const interval = cleanInterval(patch.checkIntervalMinutes)
  if (interval) set.checkIntervalMinutes = interval

  const updated = await db.transaction(async (tx) => {
    const rows = await tx.update(monitoredDomains).set(set).where(eq(monitoredDomains.id, id)).returning()
    if (!rows.length) return false
    if (recipients) {
      await tx.delete(domainRecipients).where(eq(domainRecipients.domainId, id))
      if (recipients.length) {
        await tx.insert(domainRecipients).values(recipients.map((email) => ({ domainId: id, email })))
      }
    }
    return true
  })
  return updated ? getDomain(db, id) : null
}

export async function removeDomain(db: Db, id: string): Promise<boolean> {
  const rows = await db.delete(monitoredDomains).where(eq(monitoredDomains.id, id)).returning({ id: monitoredDomains.id })
  return rows.length > 0
}

/** Make a domain due now (used by "check now" style manual triggers). */
export async function markDue(db: Db, id: string, now = new Date()): Promise<boolean> {
  const rows = await db
    .update(monitoredDomains)
    .set({ nextCheckAt: now })
    .where(eq(monitoredDomains.id, id))
    .returning({ id: monitoredDomains.id })
  return rows.length > 0
}
