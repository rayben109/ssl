"use server"

/**
 * Server actions for the customer dashboard. Each one re-reads the session
 * (actions are public POST endpoints) and goes through lib/accounts/domains,
 * which only touches domains the signed-in user owns.
 */
import { revalidatePath } from "next/cache"
import { redirect } from "next/navigation"
import type { ActionState } from "@/lib/action-state"
import { addUserDomain, deleteAccount, markAllUserDomainsDue, markUserDomainDue, removeUserDomain, updateUserDomain } from "@/lib/accounts/domains"
import { endUserSession, requireUser } from "@/lib/accounts/request"
import { getDb, isDatabaseConfigured } from "@/lib/db/client"
import { mailerFromEnv } from "@/lib/email/mailer"
import { UUID, parseEmails, parseThresholds, str } from "@/lib/monitoring/form"
import { createLogger } from "@/lib/monitoring/logger"
import { ValidationError } from "@/lib/monitoring/registry"
import { runMonitoring } from "@/lib/monitoring/run"

const log = createLogger({ component: "dashboard" })

function failure(err: unknown, fallback: string): ActionState {
  if (err instanceof ValidationError) return { ok: false, message: err.message }
  log.error("dashboard.action_failed", { error: err instanceof Error ? err.message : String(err) })
  return { ok: false, message: fallback }
}

const unavailable: ActionState = { ok: false, message: "The service is temporarily unavailable." }

function refresh(id?: string) {
  revalidatePath("/dashboard")
  if (id) revalidatePath(`/dashboard/domains/${id}`)
}

/** Checks one domain right away; the result is reported, not thrown. */
async function checkOne(id: string) {
  return runMonitoring({ db: getDb(), trigger: "manual", mailer: mailerFromEnv(), onlyDomainIds: [id] })
}

export async function addMyDomain(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser()
  if (!isDatabaseConfigured()) return unavailable
  try {
    const port = str(form, "port")
    const domain = await addUserDomain(getDb(), user, {
      hostname: str(form, "hostname"),
      port: port ? Number(port) : undefined,
      label: str(form, "label") || null,
      recipients: parseEmails(str(form, "recipients")),
    })
    await checkOne(domain.id)
    refresh()
    return { ok: true, message: `${domain.hostname} added and checked.` }
  } catch (err) {
    return failure(err, "Could not add the domain.")
  }
}

export async function updateMyDomain(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser()
  if (!isDatabaseConfigured()) return unavailable
  const id = str(form, "id")
  if (!UUID.test(id)) return { ok: false, message: "Unknown domain." }
  try {
    const interval = str(form, "checkIntervalMinutes")
    const updated = await updateUserDomain(getDb(), user, id, {
      label: str(form, "label") || null,
      recipients: parseEmails(str(form, "recipients")),
      notifyThresholds: parseThresholds(str(form, "thresholds")),
      checkIntervalMinutes: interval ? Number(interval) : undefined,
      notifyEnabled: form.get("notifyEnabled") === "on",
      enabled: form.get("enabled") === "on",
    })
    if (!updated) return { ok: false, message: "Domain not found." }
    refresh(id)
    return { ok: true, message: "Settings saved." }
  } catch (err) {
    return failure(err, "Could not save the settings.")
  }
}

export async function checkMyDomain(id: string): Promise<ActionState> {
  const user = await requireUser()
  if (!isDatabaseConfigured()) return unavailable
  if (!UUID.test(id)) return { ok: false, message: "Unknown domain." }
  try {
    if (!(await markUserDomainDue(getDb(), user, id))) return { ok: false, message: "Domain not found." }
    const summary = await checkOne(id)
    refresh(id)
    if (summary.status !== "completed" || !summary.domainsChecked) return { ok: false, message: "The check couldn't run. Try again shortly." }
    return summary.domainsFailed
      ? { ok: false, message: "Checked, but the certificate could not be read. See the details below." }
      : { ok: true, message: "Certificate checked." }
  } catch (err) {
    return failure(err, "The check failed.")
  }
}

/** "Check all": checks every active domain in the user's list right away. */
export async function checkAllMyDomains(): Promise<ActionState> {
  const user = await requireUser()
  if (!isDatabaseConfigured()) return unavailable
  try {
    const db = getDb()
    const { ids, recent, paused } = await markAllUserDomainsDue(db, user)
    if (!ids.length) {
      return { ok: false, message: recent ? "Everything was checked less than a minute ago." : "No active domains to check." }
    }
    const s = await runMonitoring({ db, trigger: "manual", mailer: mailerFromEnv(), onlyDomainIds: ids })
    refresh()
    if (s.status !== "completed") return { ok: false, message: "The check run failed. Try again shortly." }
    const parts = [`Checked ${s.domainsChecked} of ${ids.length} domain${ids.length === 1 ? "" : "s"}`]
    if (s.domainsFailed) parts.push(`${s.domainsFailed} couldn't be read`)
    if (s.timeBudgetExhausted || s.domainsChecked < ids.length) parts.push("the rest run in the next scheduled pass")
    if (recent) parts.push(`${recent} skipped (checked under a minute ago)`)
    if (paused) parts.push(`${paused} paused`)
    return { ok: !s.domainsFailed, message: parts.join(" · ") + "." }
  } catch (err) {
    return failure(err, "The check failed.")
  }
}

export async function removeMyDomain(id: string): Promise<ActionState> {
  const user = await requireUser()
  if (!isDatabaseConfigured()) return unavailable
  if (!UUID.test(id)) return { ok: false, message: "Unknown domain." }
  try {
    const removed = await removeUserDomain(getDb(), user, id)
    refresh()
    return removed ? { ok: true, message: "Domain removed." } : { ok: false, message: "Domain not found." }
  } catch (err) {
    return failure(err, "Could not remove the domain.")
  }
}

export async function signOut(): Promise<void> {
  await endUserSession()
  redirect("/login")
}

export async function deleteMyAccount(_prev: ActionState, form: FormData): Promise<ActionState> {
  const user = await requireUser()
  if (!isDatabaseConfigured()) return unavailable
  if (str(form, "confirm").toLowerCase() !== user.email) {
    return { ok: false, message: "Type your email address exactly to confirm." }
  }
  try {
    await deleteAccount(getDb(), user.id)
  } catch (err) {
    return failure(err, "Could not delete the account.")
  }
  await endUserSession()
  redirect("/login?deleted=1")
}
