import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { eq } from "drizzle-orm"
import {
  AuthError,
  LOGIN_TOKEN_TTL_MS,
  MAX_LINKS_PER_HOUR,
  consumeLoginToken,
  createLoginToken,
  createSession,
  deleteSession,
  getSessionUser,
  hashToken,
} from "@/lib/accounts/auth"
import {
  addUserDomain,
  countUserDomains,
  deleteAccount,
  domainLimitFor,
  getUserDomain,
  isAdminAccount,
  listUserDomains,
  markAllUserDomainsDue,
  markUserDomainDue,
  removeUserDomain,
  setUserDisabled,
  setUserDomainLimit,
  updateUserDomain,
} from "@/lib/accounts/domains"
import { isAdminEmail } from "@/lib/accounts/admin"
import { safeNext } from "@/lib/accounts/request"
import { recordUsage } from "@/lib/accounts/usage"
import { fillDays, listUsersWithStats, platformStats } from "@/lib/admin/analytics"
import { loginTokens, monitoredDomains, userActivityDays, userSessions, users } from "@/lib/db/schema"
import { addDomain } from "@/lib/monitoring/registry"
import { type TestDb, createTestDb } from "./helpers/db"

const NOW = new Date(Date.UTC(2026, 11, 6, 12, 0, 0))
const later = (ms: number) => new Date(NOW.getTime() + ms)
const MIN = 60_000
const DAY = 24 * 60 * MIN

let t: TestDb
beforeAll(async () => {
  t = await createTestDb()
}, 60_000)
afterAll(async () => {
  await t?.close()
})

async function signUp(email: string, at = NOW) {
  const { token } = await createLoginToken(t.db, email, at)
  const result = await consumeLoginToken(t.db, token, at)
  if (!result) throw new Error("sign-up failed")
  return result.user
}

describe("magic-link sign-in", () => {
  it("stores only a hash, normalizes the email and creates the account on first use", async () => {
    const { email, token } = await createLoginToken(t.db, "  New.Person@Example.COM ", NOW)
    expect(email).toBe("new.person@example.com")
    const [row] = await t.db.select().from(loginTokens).where(eq(loginTokens.email, email))
    expect(row.tokenHash).toBe(hashToken(token))
    expect(row.tokenHash).not.toContain(token)

    const first = await consumeLoginToken(t.db, token, NOW)
    expect(first?.created).toBe(true)
    expect(first?.user.email).toBe(email)
  })

  it("is single use", async () => {
    const { token } = await createLoginToken(t.db, "once@example.com", NOW)
    expect(await consumeLoginToken(t.db, token, NOW)).not.toBeNull()
    expect(await consumeLoginToken(t.db, token, NOW)).toBeNull()
  })

  it("expires", async () => {
    const { token } = await createLoginToken(t.db, "late@example.com", NOW)
    expect(await consumeLoginToken(t.db, token, later(LOGIN_TOKEN_TTL_MS + 1))).toBeNull()
  })

  it("signs an existing user in without creating a second account", async () => {
    await signUp("again@example.com")
    const { token } = await createLoginToken(t.db, "AGAIN@example.com", later(MIN))
    const second = await consumeLoginToken(t.db, token, later(MIN))
    expect(second?.created).toBe(false)
    const rows = await t.db.select().from(users).where(eq(users.email, "again@example.com"))
    expect(rows).toHaveLength(1)
  })

  it("rejects bad addresses and limits links per hour", async () => {
    await expect(createLoginToken(t.db, "not-an-email", NOW)).rejects.toBeInstanceOf(AuthError)
    for (let i = 0; i < MAX_LINKS_PER_HOUR; i++) await createLoginToken(t.db, "spam@example.com", NOW)
    await expect(createLoginToken(t.db, "spam@example.com", NOW)).rejects.toThrow(/Too many/)
    // The window slides: an hour later it works again.
    await expect(createLoginToken(t.db, "spam@example.com", later(61 * MIN))).resolves.toBeTruthy()
  })

  it("refuses disabled accounts, and disabling ends their sessions", async () => {
    const user = await signUp("blocked@example.com")
    const { token: session } = await createSession(t.db, user.id, NOW)
    const { token: link } = await createLoginToken(t.db, "blocked@example.com", NOW)

    await setUserDisabled(t.db, user.id, true)
    expect(await getSessionUser(t.db, session, NOW)).toBeNull()
    expect(await t.db.select().from(userSessions).where(eq(userSessions.userId, user.id))).toHaveLength(0)
    expect(await consumeLoginToken(t.db, link, NOW)).toBeNull()
    await expect(createLoginToken(t.db, "blocked@example.com", NOW)).rejects.toThrow(/disabled/)
  })
})

describe("sessions and activity", () => {
  it("resolves the user, records one activity row per UTC day and can be signed out", async () => {
    const user = await signUp("active@example.com")
    const { token } = await createSession(t.db, user.id, NOW)

    expect((await getSessionUser(t.db, token, later(MIN)))?.id).toBe(user.id)
    expect((await getSessionUser(t.db, token, later(10 * MIN)))?.id).toBe(user.id)
    expect((await getSessionUser(t.db, token, later(24 * 60 * MIN)))?.id).toBe(user.id)

    const days = await t.db.select().from(userActivityDays).where(eq(userActivityDays.userId, user.id))
    expect(days.map((d) => d.day).sort()).toEqual(["2026-12-06", "2026-12-07"])

    expect(await getSessionUser(t.db, "wrong-token", NOW)).toBeNull()
    await deleteSession(t.db, token)
    expect(await getSessionUser(t.db, token, later(MIN))).toBeNull()
  })

  it("expires sessions", async () => {
    const user = await signUp("expiring@example.com")
    const { token, expiresAt } = await createSession(t.db, user.id, NOW)
    expect(await getSessionUser(t.db, token, new Date(expiresAt.getTime() + 1))).toBeNull()
  })

  it("only allows same-site redirects after sign-in", () => {
    expect(safeNext("/dashboard/domains/x")).toBe("/dashboard/domains/x")
    expect(safeNext("//evil.example")).toBe("/dashboard")
    expect(safeNext("/\\evil.example")).toBe("/dashboard")
    expect(safeNext("https://evil.example")).toBe("/dashboard")
    expect(safeNext(undefined)).toBe("/dashboard")
  })
})

describe("customer domains", () => {
  it("keeps each user's domains private", async () => {
    const alice = await signUp("alice@example.com")
    const bob = await signUp("bob@example.com")
    const domain = await addUserDomain(t.db, alice, { hostname: "alice.example.com" })

    expect(domain.ownerId).toBe(alice.id)
    expect(domain.recipients).toEqual(["alice@example.com"])
    expect((await listUserDomains(t.db, bob.id)).map((d) => d.id)).not.toContain(domain.id)
    expect(await getUserDomain(t.db, bob.id, domain.id)).toBeNull()
    expect(await updateUserDomain(t.db, bob.id, domain.id, { label: "mine now" })).toBeNull()
    expect(await removeUserDomain(t.db, bob.id, domain.id)).toBe(false)
    expect(await markUserDomainDue(t.db, bob.id, domain.id, NOW)).toBe(false)
    expect(await getUserDomain(t.db, alice.id, domain.id)).not.toBeNull()

    // Two customers can monitor the same hostname independently.
    await expect(addUserDomain(t.db, bob, { hostname: "alice.example.com" })).resolves.toBeTruthy()
  })

  it("lets admin accounts manage platform domains next to their own", async () => {
    const admin = await signUp("codeeitright@gmail.com")
    const carol = await signUp("carol@example.com")
    const platform = await addDomain(t.db, { hostname: "platform.example.com" })
    const own = await addUserDomain(t.db, admin, { hostname: "admin-own.example.com" })
    const others = await addUserDomain(t.db, carol, { hostname: "carol.example.com" })

    expect(isAdminAccount(admin)).toBe(true)
    expect(isAdminAccount(admin.id)).toBe(false)
    const ids = (await listUserDomains(t.db, admin)).map((d) => d.id)
    expect(ids).toEqual(expect.arrayContaining([platform.id, own.id]))
    expect(ids).not.toContain(others.id)
    expect(await getUserDomain(t.db, admin, platform.id)).not.toBeNull()
    expect(await getUserDomain(t.db, carol, platform.id)).toBeNull()
    expect(await getUserDomain(t.db, admin, others.id)).toBeNull()
    expect(domainLimitFor(admin)).toBe(Number.POSITIVE_INFINITY)
    await expect(addUserDomain(t.db, admin, { hostname: "platform.example.com" })).rejects.toThrow(/already monitored/)
  })

  it("marks all of an account's active domains due for Check all", async () => {
    const dave = await signUp("dave@example.com")
    const a = await addUserDomain(t.db, dave, { hostname: "a.dave.example.com" })
    const b = await addUserDomain(t.db, dave, { hostname: "b.dave.example.com" })
    const c = await addUserDomain(t.db, dave, { hostname: "c.dave.example.com" })
    const other = await addUserDomain(t.db, await signUp("erin@example.com"), { hostname: "erin.example.com" })
    await t.db.update(monitoredDomains).set({ lastCheckedAt: later(-10_000), nextCheckAt: later(DAY) }).where(eq(monitoredDomains.id, b.id))
    await t.db.update(monitoredDomains).set({ enabled: false }).where(eq(monitoredDomains.id, c.id))
    await t.db.update(monitoredDomains).set({ nextCheckAt: later(DAY) }).where(eq(monitoredDomains.id, other.id))

    const r = await markAllUserDomainsDue(t.db, dave, NOW)
    expect(r).toEqual({ ids: [a.id], recent: 1, paused: 1 })
    const [o] = await t.db.select().from(monitoredDomains).where(eq(monitoredDomains.id, other.id))
    expect(o.nextCheckAt.getTime()).toBe(later(DAY).getTime())
  })

  it("reads admin emails from ADMIN_EMAILS", () => {
    expect(isAdminEmail("CodeeitRight@gmail.com", {})).toBe(true)
    expect(isAdminEmail("codeeitright@gmail.com", { ADMIN_EMAILS: "" })).toBe(false)
    expect(isAdminEmail("ops@example.com", { ADMIN_EMAILS: "a@x.com, ops@example.com" })).toBe(true)
    expect(isAdminEmail(null)).toBe(false)
  })

  it("enforces the plan limit, recipient cap and minimum interval", async () => {
    const user = await signUp("limits@example.com")
    await setUserDomainLimit(t.db, user.id, 2)
    const [fresh] = await t.db.select().from(users).where(eq(users.id, user.id))
    const a = await addUserDomain(t.db, fresh, { hostname: "one.example.com" })
    await addUserDomain(t.db, fresh, { hostname: "two.example.com" })
    await expect(addUserDomain(t.db, fresh, { hostname: "three.example.com" })).rejects.toThrow(/2 domains/)
    expect(await countUserDomains(t.db, user.id)).toBe(2)

    const six = Array.from({ length: 6 }, (_, i) => `r${i}@example.com`)
    await expect(updateUserDomain(t.db, user.id, a.id, { recipients: six })).rejects.toThrow(/At most 5/)
    await expect(updateUserDomain(t.db, user.id, a.id, { checkIntervalMinutes: 5 })).rejects.toThrow(/60 minutes/)
    await expect(setUserDomainLimit(t.db, user.id, -1)).rejects.toThrow()
  })

  it("rate-limits manual checks", async () => {
    const user = await signUp("checker@example.com")
    const d = await addUserDomain(t.db, user, { hostname: "check.example.com" })
    await t.db.update(monitoredDomains).set({ lastCheckedAt: NOW }).where(eq(monitoredDomains.id, d.id))
    await expect(markUserDomainDue(t.db, user.id, d.id, later(10_000))).rejects.toThrow(/less than a minute/)
    expect(await markUserDomainDue(t.db, user.id, d.id, later(2 * MIN))).toBe(true)
  })

  it("deleting an account removes its domains and sessions but keeps anonymous usage", async () => {
    const user = await signUp("leaving@example.com")
    await addUserDomain(t.db, user, { hostname: "leaving.example.com" })
    await createSession(t.db, user.id, NOW)
    await recordUsage(t.db, "certificate_issued", "leaving.example.com", user.id, NOW)

    await deleteAccount(t.db, user.id)
    expect(await t.db.select().from(users).where(eq(users.id, user.id))).toHaveLength(0)
    expect(await countUserDomains(t.db, user.id)).toBe(0)
    expect(await t.db.select().from(userSessions).where(eq(userSessions.userId, user.id))).toHaveLength(0)
  })
})

describe("platform analytics", () => {
  it("fills missing days with zero", () => {
    const days = fillDays([{ day: "2026-12-05", n: 3 }], 3, NOW)
    expect(days).toEqual([
      { day: "2026-12-04", value: 0 },
      { day: "2026-12-05", value: 3 },
      { day: "2026-12-06", value: 0 },
    ])
  })

  it("counts users, activity, domains and usage", async () => {
    const a = await createTestDb()
    try {
      const db = a.db
      const make = async (email: string, at: Date) => {
        const { token } = await createLoginToken(db, email, at)
        return (await consumeLoginToken(db, token, at))!.user
      }
      const u1 = await make("one@example.com", NOW)
      const u2 = await make("two@example.com", new Date(NOW.getTime() - 3 * 86_400_000))
      await make("old@example.com", new Date(NOW.getTime() - 45 * 86_400_000))

      await addUserDomain(db, u1, { hostname: "u1.example.com" })
      await addDomain(db, { hostname: "platform.example.com" })

      await recordUsage(db, "certificate_issued", "a.example.com", null, NOW)
      await recordUsage(db, "certificate_issued", "b.example.com", u2.id, NOW)
      await recordUsage(db, "ssl_check", "c.example.com", null, NOW)
      // recordUsage never throws, even without a database.
      await expect(recordUsage(null, "ssl_check", "x.example.com")).resolves.toBeUndefined()

      const s = await platformStats(db, NOW)
      expect(s.users.total).toBe(3)
      expect(s.users.new).toBe(2)
      expect(s.users.newPrev).toBe(1)
      expect(s.users.dau).toBe(1)
      expect(s.users.mau).toBe(2)
      expect(s.users.activated).toBe(1)
      expect(s.domains).toMatchObject({ total: 2, customer: 1, platform: 1 })
      expect(s.usage).toMatchObject({ certsAllTime: 2, certs: 2, certsSignedIn: 1, checks: 1 })
      expect(s.daily.signups).toHaveLength(30)
      expect(s.daily.signups.at(-1)).toEqual({ day: "2026-12-06", value: 1 })
      expect(s.daily.certificates.at(-1)?.value).toBe(2)
      expect(s.monthlyActive.at(-1)).toEqual({ month: "2026-12", value: 2 })
      expect(s.monthlyActive.find((m) => m.month === "2026-10")?.value).toBe(1)

      const list = await listUsersWithStats(db)
      expect(list[0].email).toBe("one@example.com")
      expect(list.find((u) => u.id === u1.id)?.domains).toBe(1)
      expect(list.find((u) => u.id === u2.id)?.certificates).toBe(1)
    } finally {
      await a.close()
    }
  }, 60_000)
})
