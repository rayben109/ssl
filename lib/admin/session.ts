/**
 * Admin sign-in for the monitoring dashboard (single operator, no user accounts).
 *
 * - The password is ADMIN_PASSWORD (min 12 chars) or, if unset, MONITOR_ADMIN_TOKEN.
 *   With neither configured, sign-in is disabled (fails closed).
 * - A session is a stateless cookie: "v1.<expiresAtMs>.<hmac>". The HMAC key is
 *   derived from the password, so changing the password signs everyone out.
 * - Pure functions here take `env`/`now` so they can be unit-tested; the cookie
 *   helpers that need Next.js request context live in ./guard.ts.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto"
import { secretsMatch } from "@/lib/auth/bearer"

type Env = Record<string, string | undefined>

export const SESSION_COOKIE = "ssl_admin_session"
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000

const MIN_PASSWORD = 12
const MIN_TOKEN = 16

/** The secret the admin signs in with, or null when sign-in is not configured. */
export function adminSecret(env: Env = process.env): string | null {
  const password = env.ADMIN_PASSWORD?.trim()
  if (password) return password.length >= MIN_PASSWORD ? password : null
  const token = env.MONITOR_ADMIN_TOKEN?.trim()
  return token && token.length >= MIN_TOKEN ? token : null
}

/** Explains why sign-in is disabled, for the login page. */
export function adminConfigProblem(env: Env = process.env): string | null {
  if (adminSecret(env)) return null
  if (env.ADMIN_PASSWORD?.trim()) return `ADMIN_PASSWORD must be at least ${MIN_PASSWORD} characters.`
  return "Set ADMIN_PASSWORD (or MONITOR_ADMIN_TOKEN) to enable the admin dashboard."
}

export function checkPassword(input: string, env: Env = process.env): boolean {
  const secret = adminSecret(env)
  return Boolean(secret && input && secretsMatch(input, secret))
}

function signingKey(secret: string): Buffer {
  return createHash("sha256").update(`ssl-admin-session:v1:${secret}`).digest()
}

function sign(expiresAt: number, secret: string): string {
  return createHmac("sha256", signingKey(secret)).update(`admin|${expiresAt}`).digest("base64url")
}

export function createSessionToken(env: Env = process.env, now = Date.now()): string {
  const secret = adminSecret(env)
  if (!secret) throw new Error("Admin sign-in is not configured")
  const expiresAt = now + SESSION_TTL_MS
  return `v1.${expiresAt}.${sign(expiresAt, secret)}`
}

export function verifySessionToken(token: string | undefined, env: Env = process.env, now = Date.now()): boolean {
  const secret = adminSecret(env)
  if (!secret || !token) return false
  const [version, exp, mac] = token.split(".")
  if (version !== "v1" || !exp || !mac || !/^\d+$/.test(exp)) return false
  const expiresAt = Number(exp)
  // Reject expired tokens, and ones that claim a lifetime longer than we ever issue.
  if (expiresAt <= now || expiresAt > now + SESSION_TTL_MS) return false
  const expected = Buffer.from(sign(expiresAt, secret))
  const given = Buffer.from(mac)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/**
 * Failed sign-in throttle: MAX_FAILURES per WINDOW per client. In-memory, so on
 * serverless it is per instance — the long random token is the real defence.
 */
const MAX_FAILURES = 5
const WINDOW_MS = 15 * 60 * 1000
const failures = new Map<string, { count: number; resetAt: number }>()

export function loginBlockedFor(client: string, now = Date.now()): number {
  const f = failures.get(client)
  if (!f || f.resetAt <= now) return 0
  return f.count >= MAX_FAILURES ? Math.ceil((f.resetAt - now) / 1000) : 0
}

export function recordLoginFailure(client: string, now = Date.now()): void {
  const f = failures.get(client)
  if (!f || f.resetAt <= now) failures.set(client, { count: 1, resetAt: now + WINDOW_MS })
  else f.count++
  if (failures.size > 10_000) for (const [k, v] of failures) if (v.resetAt <= now) failures.delete(k)
}

export function clearLoginFailures(client: string): void {
  failures.delete(client)
}
