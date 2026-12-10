/** Request-bound session helpers (Next.js cookies/headers); server-side only. */
import { cookies, headers } from "next/headers"
import { redirect } from "next/navigation"
import { isAdminEmail } from "@/lib/accounts/admin"
import { getCurrentUser } from "@/lib/accounts/request"
import { SESSION_COOKIE, SESSION_TTL_MS, createSessionToken, verifySessionToken } from "./session"

/** Admin password session, or a signed-in customer whose email is in ADMIN_EMAILS. */
export async function isAdmin(): Promise<boolean> {
  const jar = await cookies()
  if (verifySessionToken(jar.get(SESSION_COOKIE)?.value)) return true
  const user = await getCurrentUser()
  return isAdminEmail(user?.email)
}

/** Call at the top of every admin page and server action. */
export async function requireAdmin(): Promise<void> {
  if (!(await isAdmin())) redirect("/admin/login")
}

export async function startSession(): Promise<void> {
  const jar = await cookies()
  jar.set(SESSION_COOKIE, createSessionToken(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: "/admin",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  })
}

export async function endSession(): Promise<void> {
  const jar = await cookies()
  jar.delete({ name: SESSION_COOKIE, path: "/admin" })
}

export async function clientKey(): Promise<string> {
  const h = await headers()
  return h.get("x-forwarded-for")?.split(",")[0].trim() || h.get("x-real-ip") || "unknown"
}
