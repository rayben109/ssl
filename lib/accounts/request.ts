/** Request-bound customer session helpers (Next.js cookies); server-side only. */
import { cache } from "react"
import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { getDb, isDatabaseConfigured } from "@/lib/db/client"
import type { UsageEventType, User } from "@/lib/db/schema"
import { SESSION_TTL_MS, createSession, deleteSession, getSessionUser } from "./auth"
import { recordUsage } from "./usage"

export const USER_SESSION_COOKIE = "ssl_session"

/** The signed-in customer for this request (looked up once per request), or null. */
export const getCurrentUser = cache(async (): Promise<User | null> => {
  if (!isDatabaseConfigured()) return null
  const jar = await cookies()
  const token = jar.get(USER_SESSION_COOKIE)?.value
  if (!token) return null
  try {
    return await getSessionUser(getDb(), token)
  } catch {
    return null
  }
})

/** Call at the top of every customer page and server action. */
export async function requireUser(next?: string): Promise<User> {
  const user = await getCurrentUser()
  if (!user) redirect(next ? `/login?next=${encodeURIComponent(next)}` : "/login")
  return user
}

export async function startUserSession(userId: string): Promise<void> {
  const { token } = await createSession(getDb(), userId)
  const jar = await cookies()
  jar.set(USER_SESSION_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    // Lax so that links from alert emails to the dashboard arrive signed in.
    sameSite: "lax",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  })
}

export async function endUserSession(): Promise<void> {
  const jar = await cookies()
  const token = jar.get(USER_SESSION_COOKIE)?.value
  if (token && isDatabaseConfigured()) await deleteSession(getDb(), token).catch(() => {})
  jar.delete({ name: USER_SESSION_COOKIE, path: "/" })
}

/** Only allow same-site relative paths as post-sign-in destinations. */
export function safeNext(next: unknown, fallback = "/dashboard"): string {
  if (typeof next !== "string" || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback
  return next.length > 500 ? fallback : next
}

/** Counts a use of a public tool, linked to the signed-in user if there is one. Never throws. */
export async function trackUsage(type: UsageEventType, domain: string | null): Promise<void> {
  if (!isDatabaseConfigured()) return
  const user = await getCurrentUser()
  await recordUsage(getDb(), type, domain, user?.id ?? null)
}
