"use server"

/**
 * Server actions for the admin dashboard. Every action re-checks the session:
 * actions are public POST endpoints, so the page-level check is not enough.
 * Next.js also rejects cross-origin action calls, and the session cookie is
 * SameSite=Strict.
 */
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import { clearLoginFailures, checkPassword, loginBlockedFor, recordLoginFailure } from "@/lib/admin/session"
import { clientKey, endSession, requireAdmin, startSession } from "@/lib/admin/guard"
import { getDb, isDatabaseConfigured } from "@/lib/db/client"
import { createSmtpMailer, getSmtpConfig, isSmtpConfigured, mailerFromEnv } from "@/lib/email/mailer"
import { renderTestEmail } from "@/lib/email/templates"
import { createLogger } from "@/lib/monitoring/logger"
import { ValidationError, addDomain, markDue, removeDomain, updateDomain } from "@/lib/monitoring/registry"
import { runMonitoring } from "@/lib/monitoring/run"
import { isValidEmail } from "@/lib/domain"

export type ActionState = { ok: boolean; message: string } | null

const log = createLogger({ component: "admin" })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const str = (form: FormData, key: string) => String(form.get(key) ?? "").trim()

/** "a@x.com, b@y.com" or one per line. */
function parseEmails(raw: string): string[] {
  return raw.split(/[\s,;]+/).map((e) => e.trim()).filter(Boolean)
}

/** "30, 14, 7, 1, expired" -> [30,14,7,1,0]; blank -> null (use the global default). */
function parseThresholds(raw: string): number[] | null {
  if (!raw) return null
  const days = raw.split(/[\s,]+/).filter(Boolean).map((t) => (t.toLowerCase() === "expired" ? 0 : Number(t)))
  if (days.some((d) => !Number.isInteger(d) || d < 0 || d > 365)) {
    throw new ValidationError('Alert days must be whole numbers from 0 to 365, or "expired".')
  }
  return days
}

function dbOrError(): ActionState | null {
  return isDatabaseConfigured() ? null : { ok: false, message: "DATABASE_URL is not configured." }
}

function failure(err: unknown, fallback: string): ActionState {
  if (err instanceof ValidationError) return { ok: false, message: err.message }
  log.error("admin.action_failed", { error: err instanceof Error ? err.message : String(err) })
  return { ok: false, message: fallback }
}

// ── Session ────────────────────────────────────────────────────────────────

export async function login(_prev: ActionState, form: FormData): Promise<ActionState> {
  const client = await clientKey()
  const wait = loginBlockedFor(client)
  if (wait) return { ok: false, message: `Too many attempts. Try again in ${Math.ceil(wait / 60)} min.` }

  if (!checkPassword(String(form.get("password") ?? ""))) {
    recordLoginFailure(client)
    log.warn("admin.login_failed", { client })
    return { ok: false, message: "That password is not correct." }
  }
  clearLoginFailures(client)
  await startSession()
  log.info("admin.login", { client })
  redirect("/admin")
}

export async function logout(): Promise<void> {
  await endSession()
  redirect("/admin/login")
}

// ── Domains ────────────────────────────────────────────────────────────────

export async function addDomainAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin()
  const noDb = dbOrError()
  if (noDb) return noDb
  try {
    const port = str(form, "port")
    const domain = await addDomain(getDb(), {
      hostname: str(form, "hostname"),
      port: port ? Number(port) : undefined,
      label: str(form, "label") || null,
      recipients: parseEmails(str(form, "recipients")),
    })
    // Check it straight away so the dashboard shows real certificate data.
    await runMonitoring({ db: getDb(), trigger: "manual", mailer: mailerFromEnv(), onlyDomainIds: [domain.id] })
    revalidatePath("/admin")
    return { ok: true, message: `${domain.hostname} added and checked.` }
  } catch (err) {
    return failure(err, "Could not add the domain.")
  }
}

export async function updateDomainAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin()
  const noDb = dbOrError()
  if (noDb) return noDb
  const id = str(form, "id")
  if (!UUID.test(id)) return { ok: false, message: "Unknown domain." }
  try {
    const interval = str(form, "checkIntervalMinutes")
    const updated = await updateDomain(getDb(), id, {
      label: str(form, "label") || null,
      recipients: parseEmails(str(form, "recipients")),
      notifyThresholds: parseThresholds(str(form, "thresholds")),
      checkIntervalMinutes: interval ? Number(interval) : undefined,
      notifyEnabled: form.get("notifyEnabled") === "on",
      enabled: form.get("enabled") === "on",
    })
    if (!updated) return { ok: false, message: "Domain not found." }
    revalidatePath("/admin")
    revalidatePath(`/admin/domains/${id}`)
    return { ok: true, message: "Settings saved." }
  } catch (err) {
    return failure(err, "Could not save the settings.")
  }
}

export async function checkNowAction(id: string): Promise<ActionState> {
  await requireAdmin()
  const noDb = dbOrError()
  if (noDb) return noDb
  if (!UUID.test(id)) return { ok: false, message: "Unknown domain." }
  try {
    const db = getDb()
    if (!(await markDue(db, id))) return { ok: false, message: "Domain not found." }
    const summary = await runMonitoring({ db, trigger: "manual", mailer: mailerFromEnv(), onlyDomainIds: [id] })
    revalidatePath("/admin")
    revalidatePath(`/admin/domains/${id}`)
    if (summary.status !== "completed") return { ok: false, message: "The check run failed. See the activity log." }
    if (!summary.domainsChecked) return { ok: false, message: "Another run is already checking this domain." }
    return summary.domainsFailed
      ? { ok: false, message: "Checked, but the certificate could not be read. See the error below." }
      : { ok: true, message: "Certificate checked." }
  } catch (err) {
    return failure(err, "The check failed.")
  }
}

export async function deleteDomainAction(id: string): Promise<ActionState> {
  await requireAdmin()
  const noDb = dbOrError()
  if (noDb) return noDb
  if (!UUID.test(id)) return { ok: false, message: "Unknown domain." }
  try {
    const removed = await removeDomain(getDb(), id)
    revalidatePath("/admin")
    return removed ? { ok: true, message: "Domain removed." } : { ok: false, message: "Domain not found." }
  } catch (err) {
    return failure(err, "Could not remove the domain.")
  }
}

// ── Operations ─────────────────────────────────────────────────────────────

export async function runAllAction(): Promise<ActionState> {
  await requireAdmin()
  const noDb = dbOrError()
  if (noDb) return noDb
  try {
    const s = await runMonitoring({ db: getDb(), trigger: "manual", mailer: mailerFromEnv() })
    revalidatePath("/admin")
    if (s.status !== "completed") return { ok: false, message: "The run failed. See the activity log." }
    return {
      ok: true,
      message: `Checked ${s.domainsChecked} due domain${s.domainsChecked === 1 ? "" : "s"}, sent ${s.notificationsSent} alert${s.notificationsSent === 1 ? "" : "s"}.`,
    }
  } catch (err) {
    return failure(err, "The run failed.")
  }
}

export async function sendTestEmailAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin()
  const to = str(form, "to").toLowerCase()
  if (!isValidEmail(to)) return { ok: false, message: "Enter a valid email address." }
  if (!isSmtpConfigured()) return { ok: false, message: "SMTP is not configured." }
  const mailer = createSmtpMailer(getSmtpConfig())
  try {
    const r = await mailer.send({ to, ...renderTestEmail() })
    return r.ok
      ? { ok: true, message: `Accepted by the mail server for ${to}. Check that inbox.` }
      : { ok: false, message: `Not accepted: ${r.error}` }
  } finally {
    mailer.close()
  }
}
