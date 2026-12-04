import { afterEach, describe, expect, it, vi } from "vitest"
import { requireBearer, secretsMatch } from "@/lib/auth/bearer"

const SECRET = "test-cron-secret-0123456789"

function req(headers: Record<string, string> = {}, method = "GET", path = "/api/cron/monitor") {
  return new Request(`http://localhost${path}`, { method, headers })
}

describe("bearer secret check", () => {
  it("fails closed when the secret is not configured", async () => {
    const r = requireBearer(req({ authorization: "Bearer anything" }), "CRON_SECRET", {})
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.response.status).toBe(503)
  })

  it("refuses secrets that are too short", () => {
    const r = requireBearer(req({ authorization: "Bearer short" }), "CRON_SECRET", { CRON_SECRET: "short" })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.response.status).toBe(503)
  })

  it.each([
    [{}, "no header"],
    [{ authorization: "Bearer wrong-secret-value-xxxxxx" }, "wrong secret"],
    [{ authorization: SECRET }, "missing Bearer prefix"],
    [{ authorization: `Basic ${SECRET}` }, "wrong scheme"],
  ])("rejects %o (%s) with 401", (headers: Record<string, string>, _label: string) => {
    const r = requireBearer(req(headers), "CRON_SECRET", { CRON_SECRET: SECRET })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.response.status).toBe(401)
  })

  it("accepts the right secret", () => {
    expect(requireBearer(req({ authorization: `Bearer ${SECRET}` }), "CRON_SECRET", { CRON_SECRET: SECRET }).ok).toBe(true)
  })

  it("compares in constant time regardless of length", () => {
    expect(secretsMatch("a", SECRET)).toBe(false)
    expect(secretsMatch(SECRET, SECRET)).toBe(true)
  })
})

describe("scheduled job endpoint authorization", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it("rejects unauthenticated cron and manual calls before touching the database", async () => {
    vi.stubEnv("CRON_SECRET", SECRET)
    vi.stubEnv("DATABASE_URL", "")
    const { GET, POST } = await import("@/app/api/cron/monitor/route")
    expect((await GET(req())).status).toBe(401)
    expect((await POST(req({ authorization: "Bearer nope-nope-nope-nope" }, "POST"))).status).toBe(401)
  })

  it("is disabled when CRON_SECRET is unset", async () => {
    vi.stubEnv("CRON_SECRET", "")
    const { GET } = await import("@/app/api/cron/monitor/route")
    expect((await GET(req({ authorization: "Bearer " }))).status).toBe(503)
  })

  it("passes auth with the secret (then reports the missing database)", async () => {
    vi.stubEnv("CRON_SECRET", SECRET)
    vi.stubEnv("DATABASE_URL", "")
    const { GET } = await import("@/app/api/cron/monitor/route")
    const res = await GET(req({ authorization: `Bearer ${SECRET}` }))
    expect(res.status).toBe(503)
    expect(await res.json()).toEqual({ error: "DATABASE_URL is not configured" })
  })

  it("protects the admin domain API with its own token", async () => {
    vi.stubEnv("MONITOR_ADMIN_TOKEN", "admin-token-abcdefghijklmnop")
    vi.stubEnv("CRON_SECRET", SECRET)
    const { GET } = await import("@/app/api/monitor/domains/route")
    // The cron secret is NOT an admin credential
    expect((await GET(req({ authorization: `Bearer ${SECRET}` }, "GET", "/api/monitor/domains"))).status).toBe(401)
  })
})
