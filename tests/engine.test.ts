import { eq } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { checkResults, monitoredDomains, monitoringRuns, notifications } from "@/lib/db/schema"
import { addDomain, markDue } from "@/lib/monitoring/registry"
import { runMonitoring } from "@/lib/monitoring/run"
import { createTestDb, type TestDb } from "./helpers/db"
import { DAY, certResult, clock, failure, fakeInspector } from "./helpers/fixtures"

let t: TestDb

beforeAll(async () => {
  t = await createTestDb()
})
afterAll(async () => {
  await t.close()
})
beforeEach(async () => {
  await t.db.delete(monitoredDomains)
  await t.db.delete(monitoringRuns)
})

const cfg = { timeBudgetMs: 20_000, checkTimeoutMs: 1_000, batchSize: 10, concurrency: 4 }

async function notificationsFor(domainId: string) {
  return t.db.select().from(notifications).where(eq(notifications.domainId, domainId))
}

async function reload(id: string) {
  const [row] = await t.db.select().from(monitoredDomains).where(eq(monitoredDomains.id, id))
  return row
}

describe("monitoring engine", () => {
  it("records a healthy certificate and schedules the next check in 24h", async () => {
    const c = clock()
    const d = await addDomain(t.db, { hostname: "healthy.example", recipients: ["ops@example.com"] })
    const insp = fakeInspector({ "healthy.example": certResult("healthy.example", { validTo: new Date(c.now().getTime() + 80 * DAY) }) })

    const s = await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, now: c.now, config: cfg })
    expect(s).toMatchObject({ status: "completed", domainsChecked: 1, domainsSucceeded: 1, notificationsQueued: 0 })

    const row = await reload(d.id)
    expect(row.status).toBe("valid")
    expect(row.daysRemaining).toBe(80)
    expect(row.issuer).toBe("Let's Encrypt")
    expect(row.fingerprintSha256).toBeTruthy()
    expect(row.lastSuccessAt?.getTime()).toBe(c.now().getTime())
    expect(row.lastCheckedAt?.getTime()).toBe(c.now().getTime())
    expect(row.nextCheckAt.getTime()).toBe(c.now().getTime() + DAY)
    expect(row.leaseOwner).toBeNull()

    const history = await t.db.select().from(checkResults).where(eq(checkResults.domainId, d.id))
    expect(history).toHaveLength(1)
    expect(history[0]).toMatchObject({ outcome: "success", status: "valid", runId: s.runId })
  })

  it("keeps the servers-disagree warning on a successful check", async () => {
    const c = clock()
    const d = await addDomain(t.db, { hostname: "split.example" })
    const warning = "2 servers present different certificates (a expires x, b expires y); showing the soonest"
    const insp = fakeInspector({
      "split.example": certResult("split.example", { validTo: new Date(c.now().getTime() + 6 * DAY), serverWarning: warning }),
    })
    await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, now: c.now, config: cfg })

    const [check] = await t.db.select().from(checkResults).where(eq(checkResults.domainId, d.id))
    expect(check).toMatchObject({ outcome: "success", errorCode: "SERVER_MISMATCH", error: warning, daysRemaining: 6 })
    expect((await reload(d.id)).lastError).toBeNull()
  })

  it("uses MONITOR_DEFAULT_INTERVAL_MINUTES for new domains unless set per domain", async () => {
    process.env.MONITOR_DEFAULT_INTERVAL_MINUTES = "360"
    try {
      const a = await addDomain(t.db, { hostname: "interval-default.example" })
      const b = await addDomain(t.db, { hostname: "interval-custom.example", checkIntervalMinutes: 60 })
      expect(a.checkIntervalMinutes).toBe(360)
      expect(b.checkIntervalMinutes).toBe(60)
    } finally {
      delete process.env.MONITOR_DEFAULT_INTERVAL_MINUTES
    }
  })

  it("does not re-check a domain before it is due", async () => {
    const c = clock()
    await addDomain(t.db, { hostname: "notdue.example" })
    const insp = fakeInspector({ "notdue.example": certResult("notdue.example", { validTo: new Date(c.now().getTime() + 80 * DAY) }) })
    await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, now: c.now, config: cfg })
    c.advanceDays(0.5)
    const s2 = await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, now: c.now, config: cfg })
    expect(s2.domainsChecked).toBe(0)
    expect(insp.calls).toHaveLength(1)
  })

  it("queues the tightest threshold once per recipient and never duplicates it", async () => {
    const c = clock()
    const validTo = new Date(c.now().getTime() + 10 * DAY)
    const d = await addDomain(t.db, { hostname: "soon.example", recipients: ["a@example.com", "b@example.com"] })
    const insp = fakeInspector({ "soon.example": certResult("soon.example", { validTo, fingerprint: "FP:1" }) })

    const s1 = await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, now: c.now, config: cfg })
    expect(s1.notificationsQueued).toBe(2)
    let notes = await notificationsFor(d.id)
    expect(notes.map((n) => n.thresholdDays)).toEqual([14, 14])
    expect(notes.map((n) => n.recipient).sort()).toEqual(["a@example.com", "b@example.com"])
    expect(notes.every((n) => n.status === "pending" && n.severity === "warning")).toBe(true)
    expect((await reload(d.id)).status).toBe("expiring")

    // Same window again (re-checked a day later): nothing new
    c.advanceDays(1)
    const s2 = await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, now: c.now, config: cfg })
    expect(s2.domainsChecked).toBe(1)
    expect(s2.notificationsQueued).toBe(0)
    expect(await notificationsFor(d.id)).toHaveLength(2)

    // Enter the 7-day window: exactly one new notification per recipient
    c.advanceDays(2) // 7 days left
    const s3 = await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, now: c.now, config: cfg })
    expect(s3.notificationsQueued).toBe(2)
    notes = await notificationsFor(d.id)
    expect(notes.filter((n) => n.thresholdDays === 7)).toHaveLength(2)
  })

  it("forced re-checks (check now) inside the same window still don't duplicate", async () => {
    const c = clock()
    const d = await addDomain(t.db, { hostname: "force.example", recipients: ["a@example.com"] })
    const insp = fakeInspector({
      "force.example": certResult("force.example", { validTo: new Date(c.now().getTime() + 2 * DAY), fingerprint: "FP:F" }),
    })
    for (let i = 0; i < 4; i++) {
      await markDue(t.db, d.id, c.now())
      await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, now: c.now, config: cfg })
    }
    expect(insp.calls).toHaveLength(4)
    const notes = await notificationsFor(d.id)
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ thresholdDays: 3, severity: "critical" })
  })

  it("detects renewal by fingerprint and starts a new notification cycle", async () => {
    const c = clock()
    const d = await addDomain(t.db, { hostname: "renew.example", recipients: ["a@example.com"] })
    const insp = fakeInspector({
      "renew.example": certResult("renew.example", { validTo: new Date(c.now().getTime() + 25 * DAY), fingerprint: "OLD" }),
    })
    await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, now: c.now, config: cfg })
    expect((await notificationsFor(d.id)).map((n) => [n.certFingerprint, n.thresholdDays])).toEqual([["OLD", 30]])

    // Renewed: fresh 90-day certificate -> no notification, status valid
    c.advanceDays(1)
    insp.set("renew.example", certResult("renew.example", { validTo: new Date(c.now().getTime() + 90 * DAY), fingerprint: "NEW" }))
    const s = await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, now: c.now, config: cfg })
    expect(s.notificationsQueued).toBe(0)
    const row = await reload(d.id)
    expect(row).toMatchObject({ status: "valid", fingerprintSha256: "NEW", daysRemaining: 90 })

    // The NEW certificate later enters the 30-day window: it gets its own 30-day email
    c.advanceDays(61)
    const s2 = await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, now: c.now, config: cfg })
    expect(s2.notificationsQueued).toBe(1)
    const pairs = (await notificationsFor(d.id)).map((n) => `${n.certFingerprint}:${n.thresholdDays}`).sort()
    expect(pairs).toEqual(["NEW:30", "OLD:30"])
  })

  it("a monitoring error is never classified as expired and keeps the last known certificate", async () => {
    const c = clock()
    const validTo = new Date(c.now().getTime() + 40 * DAY)
    const d = await addDomain(t.db, { hostname: "flaky.example", recipients: ["a@example.com"] })
    const insp = fakeInspector({ "flaky.example": certResult("flaky.example", { validTo, fingerprint: "FP:K" }) })
    await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, now: c.now, config: cfg })

    for (const code of ["DNS_FAILURE", "TIMEOUT", "CONNECTION_FAILED"] as const) {
      c.advanceDays(1)
      insp.set("flaky.example", failure("flaky.example", code, `simulated ${code}`))
      const s = await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, now: c.now, config: cfg })
      expect(s).toMatchObject({ domainsChecked: 1, domainsFailed: 1, notificationsQueued: 0 })
      const row = await reload(d.id)
      expect(row.status).toBe("error")
      expect(row.status).not.toBe("expired")
      expect(row.lastErrorCode).toBe(code)
      expect(row.validTo?.getTime()).toBe(validTo.getTime()) // last known cert preserved
      expect(row.fingerprintSha256).toBe("FP:K")
    }
    const row = await reload(d.id)
    expect(row.consecutiveFailures).toBe(3)
    // Errors retry sooner than the normal 24h interval
    expect(row.nextCheckAt.getTime()).toBe(c.now().getTime() + 60 * 60_000)
    expect(await notificationsFor(d.id)).toHaveLength(0)

    // Recovery clears the error state
    c.advanceDays(1)
    insp.set("flaky.example", certResult("flaky.example", { validTo, fingerprint: "FP:K" }))
    await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, now: c.now, config: cfg })
    expect(await reload(d.id)).toMatchObject({ status: "valid", consecutiveFailures: 0, lastErrorCode: null })
  })

  it("marks expired certificates and queues the 'expired' notification", async () => {
    const c = clock()
    const d = await addDomain(t.db, { hostname: "dead.example", recipients: ["a@example.com"] })
    const insp = fakeInspector({
      "dead.example": certResult("dead.example", { validTo: new Date(c.now().getTime() - 2 * DAY), chainTrusted: false }),
    })
    await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, now: c.now, config: cfg })
    expect((await reload(d.id)).status).toBe("expired")
    const notes = await notificationsFor(d.id)
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ thresholdDays: 0, severity: "expired", daysRemaining: 0 })
  })

  it("marks hostname mismatches as invalid", async () => {
    const c = clock()
    const d = await addDomain(t.db, { hostname: "wrong.example" })
    const insp = fakeInspector({
      "wrong.example": certResult("wrong.example", { validTo: new Date(c.now().getTime() + 60 * DAY), hostnameMatch: false }),
    })
    await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, now: c.now, config: cfg })
    expect(await reload(d.id)).toMatchObject({ status: "invalid", hostnameMatch: false })
  })

  it("respects per-domain thresholds and notifyEnabled=false", async () => {
    const c = clock()
    const custom = await addDomain(t.db, { hostname: "custom.example", recipients: ["a@example.com"], notifyThresholds: [5, 0] })
    const muted = await addDomain(t.db, { hostname: "muted.example", recipients: ["a@example.com"], notifyEnabled: false })
    const insp = fakeInspector({
      "custom.example": certResult("custom.example", { validTo: new Date(c.now().getTime() + 10 * DAY) }),
      "muted.example": certResult("muted.example", { validTo: new Date(c.now().getTime() + 1 * DAY) }),
    })
    await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, now: c.now, config: cfg })
    expect(await notificationsFor(custom.id)).toHaveLength(0) // 10 days is outside its 5-day window
    expect(await notificationsFor(muted.id)).toHaveLength(0)
    expect((await reload(custom.id)).status).toBe("valid") // "expiring" window follows its thresholds
  })

  it("processes domains in bounded batches", async () => {
    const c = clock()
    const insp = fakeInspector()
    for (let i = 0; i < 7; i++) {
      const h = `batch${i}.example`
      await addDomain(t.db, { hostname: h })
      insp.set(h, certResult(h, { validTo: new Date(c.now().getTime() + 80 * DAY) }))
    }
    const s = await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, now: c.now, config: { ...cfg, batchSize: 3 } })
    expect(s.domainsChecked).toBe(7)
    expect(insp.calls).toHaveLength(7)
  })

  it("stops claiming when the time budget can't fit another batch, leaving work for the next run", async () => {
    const c = clock()
    const insp = fakeInspector()
    for (let i = 0; i < 4; i++) {
      const h = `budget${i}.example`
      await addDomain(t.db, { hostname: h })
      insp.set(h, certResult(h, { validTo: new Date(c.now().getTime() + 80 * DAY) }))
    }
    // checkTimeout 10s + 1s margin > 70% of a 5s budget: nothing fits
    const s = await runMonitoring({
      db: t.db,
      trigger: "test",
      inspect: insp.inspect,
      now: c.now,
      config: { timeBudgetMs: 5_000, checkTimeoutMs: 10_000, batchSize: 10, concurrency: 1 },
    })
    expect(s.domainsChecked).toBe(0)
    expect(s.timeBudgetExhausted).toBe(true)
    const s2 = await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, now: c.now, config: cfg })
    expect(s2.domainsChecked).toBe(4)
  })

  it("records each run with counts and timestamps", async () => {
    const c = clock()
    await addDomain(t.db, { hostname: "runlog.example", recipients: ["a@example.com"] })
    const insp = fakeInspector({ "runlog.example": certResult("runlog.example", { validTo: new Date(c.now().getTime() + 5 * DAY) }) })
    const s = await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, now: c.now, config: cfg })
    const [run] = await t.db.select().from(monitoringRuns).where(eq(monitoringRuns.id, s.runId))
    expect(run).toMatchObject({
      trigger: "test",
      status: "completed",
      domainsChecked: 1,
      domainsSucceeded: 1,
      notificationsQueued: 1,
    })
    expect(run.finishedAt).toBeInstanceOf(Date)
    expect(s.deliverySkipped).toBe(true) // no mailer given
  })
})

describe("concurrent monitoring runs", () => {
  it("never checks the same domain twice or duplicates notifications", async () => {
    const c = clock()
    const insp = fakeInspector({}, 20)
    const hosts: string[] = []
    for (let i = 0; i < 20; i++) {
      const h = `concurrent${i}.example`
      hosts.push(h)
      await addDomain(t.db, { hostname: h, recipients: ["ops@example.com"] })
      insp.set(h, certResult(h, { validTo: new Date(c.now().getTime() + 6 * DAY), fingerprint: `FP:${i}` }))
    }

    const runs = await Promise.all(
      [1, 2, 3].map(() =>
        runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, now: c.now, config: { ...cfg, batchSize: 4 } }),
      ),
    )

    expect(runs.reduce((n, r) => n + r.domainsChecked, 0)).toBe(20)
    expect(insp.calls).toHaveLength(20)
    expect(new Set(insp.calls).size).toBe(20)
    const notes = await t.db.select().from(notifications)
    expect(notes).toHaveLength(20)
    expect(runs.reduce((n, r) => n + r.notificationsQueued, 0)).toBe(20)
  })

  it("a run whose lease was taken over cannot overwrite the newer result", async () => {
    const c = clock()
    const d = await addDomain(t.db, { hostname: "lease.example" })
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let call = 0
    const slowFirst = async (h: string) => {
      call++
      if (call === 1) {
        await gate // first run stalls past its lease
        return certResult(h, { validTo: new Date(c.now().getTime() + 1 * DAY), fingerprint: "STALE" })
      }
      return certResult(h, { validTo: new Date(c.now().getTime() + 80 * DAY), fingerprint: "FRESH" })
    }
    const first = runMonitoring({ db: t.db, trigger: "test", inspect: slowFirst, now: c.now, config: { ...cfg, leaseMs: 30_000 } })
    // Wait until the first run holds the lease
    for (let i = 0; i < 50 && !(await reload(d.id)).leaseOwner; i++) await new Promise((r) => setTimeout(r, 10))
    expect((await reload(d.id)).leaseOwner).toBeTruthy()

    // Lease expires; a second run takes over and finishes
    c.advanceDays(0.01)
    const second = await runMonitoring({ db: t.db, trigger: "test", inspect: slowFirst, now: c.now, config: cfg })
    expect(second.domainsChecked).toBe(1)

    release()
    await first
    const row = await reload(d.id)
    expect(row.fingerprintSha256).toBe("FRESH") // stale result discarded
    expect(await notificationsFor(d.id)).toHaveLength(0)
  })
})
