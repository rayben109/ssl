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
import { endUserSession } from "@/lib/accounts/request"
import { getDb, isDatabaseConfigured } from "@/lib/db/client"
import { createSmtpMailer, getSmtpConfig, isSmtpConfigured, mailerFromEnv } from "@/lib/email/mailer"
import { renderTestEmail } from "@/lib/email/templates"
import { createLogger } from "@/lib/monitoring/logger"
import { ValidationError, addDomain, markDue, removeDomain, updateDomain } from "@/lib/monitoring/registry"
import { runMonitoring } from "@/lib/monitoring/run"
import { setUserDisabled, setUserDomainLimit } from "@/lib/accounts/domains"
import { isValidEmail } from "@/lib/domain"

import type { ActionState } from "@/lib/action-state"
import { UUID, parseEmails, parseThresholds, str } from "@/lib/monitoring/form"

const log = createLogger({ component: "admin" })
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
  // Admins who came in through their customer account are signed out of that too.
  await endUserSession()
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
    revalidatePath("/admin", "layout")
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
    revalidatePath("/admin", "layout")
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
    revalidatePath("/admin", "layout")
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
    revalidatePath("/admin", "layout")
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
    revalidatePath("/admin", "layout")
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

// ── Users ──────────────────────────────────────────────────────────────────

export async function setUserDisabledAction(id: string, disabled: boolean): Promise<ActionState> {
  await requireAdmin()
  const noDb = dbOrError()
  if (noDb) return noDb
  if (!UUID.test(id)) return { ok: false, message: "Unknown user." }
  try {
    const ok = await setUserDisabled(getDb(), id, disabled)
    revalidatePath("/admin", "layout")
    if (!ok) return { ok: false, message: "User not found." }
    return { ok: true, message: disabled ? "User disabled and signed out." : "User enabled." }
  } catch (err) {
    return failure(err, "Could not update the user.")
  }
}

export async function setUserLimitAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  await requireAdmin()
  const noDb = dbOrError()
  if (noDb) return noDb
  const id = str(form, "id")
  if (!UUID.test(id)) return { ok: false, message: "Unknown user." }
  const raw = str(form, "limit")
  try {
    const ok = await setUserDomainLimit(getDb(), id, raw === "" ? null : Number(raw))
    revalidatePath("/admin", "layout")
    return ok ? { ok: true, message: raw === "" ? "Limit reset to the default." : `Domain limit set to ${raw}.` } : { ok: false, message: "User not found." }
  } catch (err) {
    return failure(err, "Could not update the limit.")
  }
}
