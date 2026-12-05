import { describe, expect, it } from "vitest"
import { relativeTime } from "@/lib/admin/format"
import {
  SESSION_TTL_MS,
  adminConfigProblem,
  adminSecret,
  checkPassword,
  clearLoginFailures,
  createSessionToken,
  loginBlockedFor,
  recordLoginFailure,
  verifySessionToken,
} from "@/lib/admin/session"

const TOKEN = "t".repeat(64)
const env = { MONITOR_ADMIN_TOKEN: TOKEN }
const NOW = Date.UTC(2026, 11, 6, 12, 0, 0)

describe("admin password", () => {
  it("uses ADMIN_PASSWORD when set, otherwise MONITOR_ADMIN_TOKEN", () => {
    expect(adminSecret(env)).toBe(TOKEN)
    expect(adminSecret({ ...env, ADMIN_PASSWORD: "correct horse battery" })).toBe("correct horse battery")
  })

  it("fails closed when nothing usable is configured", () => {
    expect(adminSecret({})).toBeNull()
    expect(adminSecret({ MONITOR_ADMIN_TOKEN: "short" })).toBeNull()
    // A short ADMIN_PASSWORD disables sign-in rather than silently falling back to the token
    expect(adminSecret({ ...env, ADMIN_PASSWORD: "short" })).toBeNull()
    expect(adminConfigProblem({ ADMIN_PASSWORD: "short" })).toMatch(/at least 12/)
    expect(adminConfigProblem({})).toMatch(/Set ADMIN_PASSWORD/)
    expect(checkPassword("anything", {})).toBe(false)
  })

  it("checks the password exactly", () => {
    expect(checkPassword(TOKEN, env)).toBe(true)
    expect(checkPassword(TOKEN.slice(1), env)).toBe(false)
    expect(checkPassword("", env)).toBe(false)
  })
})

describe("admin session token", () => {
  it("accepts a fresh token and rejects it after it expires", () => {
    const token = createSessionToken(env, NOW)
    expect(verifySessionToken(token, env, NOW + 1000)).toBe(true)
    expect(verifySessionToken(token, env, NOW + SESSION_TTL_MS + 1)).toBe(false)
  })

  it("is invalidated by changing the password", () => {
    const token = createSessionToken(env, NOW)
    expect(verifySessionToken(token, { MONITOR_ADMIN_TOKEN: "u".repeat(64) }, NOW)).toBe(false)
    expect(verifySessionToken(token, {}, NOW)).toBe(false)
  })

  it("rejects tampered, malformed and over-long tokens", () => {
    const token = createSessionToken(env, NOW)
    const [v, exp, mac] = token.split(".")
    // Extending the expiry breaks the signature
    expect(verifySessionToken(`${v}.${Number(exp) + 60_000}.${mac}`, env, NOW)).toBe(false)
    expect(verifySessionToken(`${v}.${exp}.${mac.slice(0, -2)}xx`, env, NOW)).toBe(false)
    for (const bad of [undefined, "", "v1", "v1.abc.def", "v2." + exp + "." + mac, `${v}.${exp}`]) {
      expect(verifySessionToken(bad, env, NOW)).toBe(false)
    }
    // A correctly signed token claiming a lifetime longer than we issue is refused
    const farFuture = createSessionToken(env, NOW + 7 * SESSION_TTL_MS)
    expect(verifySessionToken(farFuture, env, NOW)).toBe(false)
  })
})

describe("sign-in throttle", () => {
  it("blocks a client after 5 failures for 15 minutes", () => {
    const client = "203.0.113.9"
    for (let i = 0; i < 4; i++) recordLoginFailure(client, NOW)
    expect(loginBlockedFor(client, NOW)).toBe(0)
    recordLoginFailure(client, NOW)
    expect(loginBlockedFor(client, NOW)).toBe(15 * 60)
    expect(loginBlockedFor("198.51.100.1", NOW)).toBe(0)
    expect(loginBlockedFor(client, NOW + 15 * 60 * 1000)).toBe(0)
    clearLoginFailures(client)
    expect(loginBlockedFor(client, NOW)).toBe(0)
  })
})

describe("relativeTime", () => {
  it("describes past and future times", () => {
    expect(relativeTime(null, NOW)).toBe("never")
    expect(relativeTime(new Date(NOW - 30_000), NOW)).toBe("just now")
    expect(relativeTime(new Date(NOW - 5 * 60_000), NOW)).toBe("5 minutes ago")
    expect(relativeTime(new Date(NOW + 2 * 3_600_000), NOW)).toBe("in 2 hours")
    expect(relativeTime(new Date(NOW - 86_400_000), NOW)).toBe("1 day ago")
  })
})
