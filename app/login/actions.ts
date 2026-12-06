"use server"

import { headers } from "next/headers"
import { redirect } from "next/navigation"
import { AuthError, LOGIN_TOKEN_TTL_MS, consumeLoginToken, createLoginToken } from "@/lib/accounts/auth"
import { safeNext, startUserSession } from "@/lib/accounts/request"
import { getDb, isDatabaseConfigured } from "@/lib/db/client"
import { mailerFromEnv } from "@/lib/email/mailer"
import { renderMagicLinkEmail } from "@/lib/email/templates"
import { createLogger } from "@/lib/monitoring/logger"
import { maskEmail } from "@/lib/monitoring/notifications"
import { siteConfig } from "@/lib/site-config"

export type LoginState = { ok: boolean; message: string; email?: string } | null

const log = createLogger({ component: "auth" })

/** Per-client throttle on top of the per-address limit in the database. */
const attempts = new Map<string, { n: number; reset: number }>()
function tooManyFrom(client: string, now = Date.now()) {
  const a = attempts.get(client)
  if (!a || a.reset <= now) {
    attempts.set(client, { n: 1, reset: now + 15 * 60 * 1000 })
    return false
  }
  return ++a.n > 10
}

/**
 * Links always point at the configured site URL, never at the request's Host
 * header (which an attacker could spoof). Local development uses the request
 * origin so links work on localhost.
 */
async function linkBase(): Promise<string> {
  if (process.env.NODE_ENV === "production") return siteConfig.url
  const h = await headers()
  const host = h.get("host")
  return host ? `${h.get("x-forwarded-proto") ?? "http"}://${host}` : siteConfig.url
}

export async function sendLoginLink(_prev: LoginState, form: FormData): Promise<LoginState> {
  if (!isDatabaseConfigured()) return { ok: false, message: "Sign-in isn't available right now." }
  const h = await headers()
  const client = h.get("x-forwarded-for")?.split(",")[0].trim() || "unknown"
  if (tooManyFrom(client)) return { ok: false, message: "Too many requests. Try again in a few minutes." }

  const mailer = mailerFromEnv()
  const devConsoleLinks = !mailer && process.env.NODE_ENV === "development"
  if (!mailer && !devConsoleLinks) return { ok: false, message: "Email sign-in isn't available right now." }

  try {
    const { email, token } = await createLoginToken(getDb(), String(form.get("email") ?? ""))
    const next = safeNext(form.get("next"))
    const url = `${await linkBase()}/auth/verify?token=${encodeURIComponent(token)}${next !== "/dashboard" ? `&next=${encodeURIComponent(next)}` : ""}`

    if (devConsoleLinks) {
      // Development without SMTP only: print the link instead of emailing it.
      console.log(`\n[dev] Sign-in link for ${email}:\n${url}\n`)
      return { ok: true, message: "Development mode: the sign-in link was printed in the server console.", email }
    }

    const result = await mailer!.send({ to: email, ...renderMagicLinkEmail({ url, email, expiresMinutes: LOGIN_TOKEN_TTL_MS / 60_000 }) })
    mailer!.close()
    if (!result.ok) {
      log.error("auth.link_send_failed", { recipient: maskEmail(email), error: result.error })
      return { ok: false, message: "We couldn't send the email. Check the address and try again." }
    }
    log.info("auth.link_sent", { recipient: maskEmail(email) })
    return { ok: true, message: "Check your inbox", email }
  } catch (err) {
    if (err instanceof AuthError) return { ok: false, message: err.message }
    log.error("auth.link_failed", { error: err instanceof Error ? err.message : String(err) })
    return { ok: false, message: "Something went wrong. Please try again." }
  }
}

export async function confirmSignIn(_prev: LoginState, form: FormData): Promise<LoginState> {
  if (!isDatabaseConfigured()) return { ok: false, message: "Sign-in isn't available right now." }
  const result = await consumeLoginToken(getDb(), String(form.get("token") ?? ""))
  if (!result) {
    return { ok: false, message: "This link has expired or was already used. Request a new one." }
  }
  await startUserSession(result.user.id)
  log.info(result.created ? "auth.signup" : "auth.login", { userId: result.user.id })
  redirect(safeNext(form.get("next")))
}
