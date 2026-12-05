/**
 * Customer sign-in by emailed one-time link, and server-side sessions.
 *
 * Tokens (link and session) are 32 random bytes; only their SHA-256 hash is
 * stored, so a database leak does not let anyone sign in. Sign-up is implicit:
 * the first successful link for an address creates the account.
 * Pure database logic: no Next.js request APIs here (see ./request.ts).
 */
import { createHash, randomBytes } from "node:crypto"
import { and, count, eq, gt, isNull, sql } from "drizzle-orm"
import type { Db } from "@/lib/db/client"
import { loginTokens, type User, userActivityDays, userSessions, users } from "@/lib/db/schema"
import { isValidEmail } from "@/lib/domain"

export const LOGIN_TOKEN_TTL_MS = 15 * 60 * 1000
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000
/** Sign-in links per address per hour. */
export const MAX_LINKS_PER_HOUR = 5
/** Session/user "last seen" writes are skipped if the last one was this recent. */
const TOUCH_EVERY_MS = 5 * 60 * 1000

export class AuthError extends Error {}

export const newToken = () => randomBytes(32).toString("base64url")
export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex")
export const normalizeEmail = (email: string) => email.trim().toLowerCase()
const utcDay = (d: Date) => d.toISOString().slice(0, 10)

/** Creates a sign-in token for `email`. Throws AuthError for bad input or too many requests. */
export async function createLoginToken(db: Db, rawEmail: string, now = new Date()): Promise<{ email: string; token: string }> {
  const email = normalizeEmail(rawEmail)
  if (!isValidEmail(email) || email.length > 254) throw new AuthError("Enter a valid email address.")

  const [{ recent }] = await db
    .select({ recent: count() })
    .from(loginTokens)
    .where(and(eq(loginTokens.email, email), gt(loginTokens.createdAt, new Date(now.getTime() - 60 * 60 * 1000))))
  if (recent >= MAX_LINKS_PER_HOUR) {
    throw new AuthError("Too many sign-in links were requested for this address. Try again in an hour.")
  }

  const [existing] = await db.select({ disabled: users.disabled }).from(users).where(eq(users.email, email))
  if (existing?.disabled) throw new AuthError("This account has been disabled. Contact support.")

  const token = newToken()
  await db.insert(loginTokens).values({
    email,
    tokenHash: hashToken(token),
    expiresAt: new Date(now.getTime() + LOGIN_TOKEN_TTL_MS),
    createdAt: now,
  })
  return { email, token }
}

/**
 * Consumes a sign-in token (single use, atomic) and returns the user, creating
 * the account on first sign-in. Returns null for unknown, used or expired tokens.
 */
export async function consumeLoginToken(db: Db, token: string, now = new Date()): Promise<{ user: User; created: boolean } | null> {
  if (!token || token.length > 200) return null
  const [row] = await db
    .update(loginTokens)
    .set({ usedAt: now })
    .where(and(eq(loginTokens.tokenHash, hashToken(token)), isNull(loginTokens.usedAt), gt(loginTokens.expiresAt, now)))
    .returning({ email: loginTokens.email })
  if (!row) return null

  const inserted = await db
    .insert(users)
    .values({ email: row.email, lastLoginAt: now, lastSeenAt: now, createdAt: now, updatedAt: now })
    .onConflictDoNothing({ target: users.email })
    .returning()
  if (inserted.length) {
    await markActive(db, inserted[0].id, now)
    return { user: inserted[0], created: true }
  }

  const [user] = await db
    .update(users)
    .set({ lastLoginAt: now, lastSeenAt: now, updatedAt: now })
    .where(eq(users.email, row.email))
    .returning()
  if (!user || user.disabled) return null
  await markActive(db, user.id, now)
  return { user, created: false }
}

export async function createSession(db: Db, userId: string, now = new Date()): Promise<{ token: string; expiresAt: Date }> {
  const token = newToken()
  const expiresAt = new Date(now.getTime() + SESSION_TTL_MS)
  await db.insert(userSessions).values({ userId, tokenHash: hashToken(token), expiresAt, createdAt: now, lastSeenAt: now })
  return { token, expiresAt }
}

/** The signed-in user for a session token, or null. Also records activity (throttled). */
export async function getSessionUser(db: Db, token: string | undefined, now = new Date()): Promise<User | null> {
  if (!token || token.length > 200) return null
  const [row] = await db
    .select({ user: users, sessionId: userSessions.id, lastSeenAt: userSessions.lastSeenAt })
    .from(userSessions)
    .innerJoin(users, eq(users.id, userSessions.userId))
    .where(and(eq(userSessions.tokenHash, hashToken(token)), gt(userSessions.expiresAt, now)))
  if (!row || row.user.disabled) return null

  if (now.getTime() - row.lastSeenAt.getTime() >= TOUCH_EVERY_MS || utcDay(row.lastSeenAt) !== utcDay(now)) {
    await db.update(userSessions).set({ lastSeenAt: now }).where(eq(userSessions.id, row.sessionId))
    await db.update(users).set({ lastSeenAt: now }).where(eq(users.id, row.user.id))
    await markActive(db, row.user.id, now)
  }
  return row.user
}

export async function deleteSession(db: Db, token: string | undefined): Promise<void> {
  if (token) await db.delete(userSessions).where(eq(userSessions.tokenHash, hashToken(token)))
}

/** Signs a user out everywhere (used when an account is disabled or deleted). */
export async function deleteAllSessions(db: Db, userId: string): Promise<void> {
  await db.delete(userSessions).where(eq(userSessions.userId, userId))
}

async function markActive(db: Db, userId: string, now: Date) {
  await db.insert(userActivityDays).values({ userId, day: utcDay(now) }).onConflictDoNothing()
}

/** Housekeeping: drop expired sessions and old sign-in tokens. */
export async function purgeExpiredAuth(db: Db, now = new Date()): Promise<void> {
  await db.delete(userSessions).where(sql`${userSessions.expiresAt} <= ${now}`)
  await db.delete(loginTokens).where(sql`${loginTokens.createdAt} < ${new Date(now.getTime() - 24 * 60 * 60 * 1000)}`)
}
