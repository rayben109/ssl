import { eq } from "drizzle-orm"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { monitoredDomains, monitoringRuns, notificationAttempts, notifications } from "@/lib/db/schema"
import { addDomain } from "@/lib/monitoring/registry"
import { retryDelayMs } from "@/lib/monitoring/notifications"
import { runMonitoring } from "@/lib/monitoring/run"
import { createTestDb, type TestDb } from "./helpers/db"
import { DAY, certResult, clock, fakeInspector, fakeMailer } from "./helpers/fixtures"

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

const cfg = { timeBudgetMs: 20_000, checkTimeoutMs: 1_000, notifyRetryBaseMinutes: 15, notifyMaxAttempts: 3 }

/** One domain 5 days from expiry with the given recipients -> one 7-day notification each. */
async function seed(c: ReturnType<typeof clock>, recipients = ["ops@example.com"], host = "mail.example") {
  const d = await addDomain(t.db, { hostname: host, recipients })
  const insp = fakeInspector({ [host]: certResult(host, { validTo: new Date(c.now().getTime() + 5 * DAY), fingerprint: `FP:${host}` }) })
  return { d, insp }
}

async function allNotes() {
  return t.db.select().from(notifications)
}

describe("email delivery", () => {
  it("sends, records the provider message id and an attempt row", async () => {
    const c = clock()
    const { insp } = await seed(c)
    const m = fakeMailer()
    const s = await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, mailer: m.mailer, now: c.now, config: cfg })

    expect(s).toMatchObject({ notificationsQueued: 1, notificationsSent: 1, notificationsFailed: 0 })
    expect(m.sent).toHaveLength(1)
    expect(m.sent[0].to).toBe("ops@example.com")
    expect(m.sent[0].subject).toContain("mail.example")
    expect(m.sent[0].subject).toContain("5 days")
    expect(m.sent[0].text).toContain("Recommended action")
    expect(m.sent[0].html).toContain("Warning")

    const [n] = await allNotes()
    expect(n).toMatchObject({ status: "sent", attempts: 1, providerResponse: "250 OK", leaseOwner: null })
    expect(n.providerMessageId).toMatch(/@test>$/)
    const attempts = await t.db.select().from(notificationAttempts).where(eq(notificationAttempts.notificationId, n.id))
    expect(attempts).toEqual([expect.objectContaining({ attemptNumber: 1, outcome: "sent", runId: s.runId })])
  })

  it("does not mark a rejected message as sent, and retries transient failures with backoff", async () => {
    const c = clock()
    const { insp } = await seed(c)
    let fail = true
    const m = fakeMailer(() =>
      fail
        ? { ok: false, permanent: false, error: "ECONNECTION: connect ETIMEDOUT", responseCode: undefined }
        : { ok: true, messageId: "<ok@test>", response: "250 queued" },
    )

    const s1 = await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, mailer: m.mailer, now: c.now, config: cfg })
    expect(s1).toMatchObject({ notificationsSent: 0, notificationsRetryScheduled: 1 })
    let [n] = await allNotes()
    expect(n.status).toBe("failed")
    expect(n.sentAt).toBeNull()
    expect(n.attempts).toBe(1)
    expect(n.lastError).toContain("ETIMEDOUT")
    expect(n.nextAttemptAt?.getTime()).toBe(c.now().getTime() + retryDelayMs(1, 15)) // +15 min

    // Before the backoff elapses: not retried
    c.set(new Date(c.now().getTime() + 10 * 60_000))
    await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, mailer: m.mailer, now: c.now, config: cfg })
    expect(m.sent).toHaveLength(1)

    // Second failure doubles the delay (30 min)
    c.set(new Date(c.now().getTime() + 6 * 60_000))
    await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, mailer: m.mailer, now: c.now, config: cfg })
    ;[n] = await allNotes()
    expect(m.sent).toHaveLength(2)
    expect(n).toMatchObject({ status: "failed", attempts: 2 })
    expect(n.nextAttemptAt?.getTime()).toBe(c.now().getTime() + 30 * 60_000)

    // Provider recovers: third attempt succeeds
    fail = false
    c.set(new Date(c.now().getTime() + 31 * 60_000))
    const s3 = await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, mailer: m.mailer, now: c.now, config: cfg })
    expect(s3.notificationsSent).toBe(1)
    ;[n] = await allNotes()
    expect(n).toMatchObject({ status: "sent", attempts: 3, providerMessageId: "<ok@test>", lastError: null })
    const attempts = await t.db.select().from(notificationAttempts).where(eq(notificationAttempts.notificationId, n.id))
    expect(attempts.map((a) => a.outcome).sort()).toEqual(["failed", "failed", "sent"])
  })

  it("gives up after max attempts", async () => {
    const c = clock()
    const { insp } = await seed(c)
    const m = fakeMailer(() => ({ ok: false, permanent: false, error: "451 try later", responseCode: 451 }))
    for (let i = 0; i < 6; i++) {
      await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, mailer: m.mailer, now: c.now, config: cfg })
      c.set(new Date(c.now().getTime() + 3 * 60 * 60_000))
    }
    expect(m.sent).toHaveLength(3) // NOTIFY_MAX_ATTEMPTS = 3
    const [n] = await allNotes()
    expect(n).toMatchObject({ status: "failed", attempts: 3, nextAttemptAt: null })
  })

  it("does not retry permanent (5xx) rejections", async () => {
    const c = clock()
    const { insp } = await seed(c)
    const m = fakeMailer(() => ({ ok: false, permanent: true, error: "550 mailbox unavailable", responseCode: 550 }))
    const s = await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, mailer: m.mailer, now: c.now, config: cfg })
    expect(s.notificationsFailed).toBe(1)
    c.advanceDays(1)
    await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, mailer: m.mailer, now: c.now, config: cfg })
    expect(m.sent).toHaveLength(1)
    const [n] = await allNotes()
    expect(n).toMatchObject({ status: "failed", nextAttemptAt: null })
    const [a] = await t.db.select().from(notificationAttempts)
    expect(a).toMatchObject({ outcome: "failed", permanent: true })
  })

  it("keeps notifications pending when SMTP is not configured, then sends them later", async () => {
    const c = clock()
    const { insp } = await seed(c)
    const s1 = await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, mailer: null, now: c.now, config: cfg })
    expect(s1.deliverySkipped).toBe(true)
    expect((await allNotes())[0].status).toBe("pending")

    const m = fakeMailer()
    const s2 = await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, mailer: m.mailer, now: c.now, config: cfg })
    expect(s2.notificationsSent).toBe(1)
  })

  it("concurrent runs never send the same notification twice", async () => {
    const c = clock()
    const hosts = Array.from({ length: 6 }, (_, i) => `dup${i}.example`)
    const insp = fakeInspector()
    for (const h of hosts) {
      await addDomain(t.db, { hostname: h, recipients: ["a@example.com", "b@example.com"] })
      insp.set(h, certResult(h, { validTo: new Date(c.now().getTime() + 2 * DAY), fingerprint: `FP:${h}` }))
    }
    // Queue everything first, without sending
    await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, mailer: null, now: c.now, config: cfg })
    expect(await allNotes()).toHaveLength(12)

    const m = fakeMailer(undefined, 15) // slow SMTP widens the race window
    const runs = await Promise.all(
      [1, 2, 3].map(() =>
        runMonitoring({
          db: t.db,
          trigger: "test",
          inspect: insp.inspect,
          mailer: m.mailer,
          now: c.now,
          config: { ...cfg, notifyBatchSize: 2 },
        }),
      ),
    )
    expect(m.sent).toHaveLength(12)
    const keys = m.sent.map((s) => `${s.to}|${s.subject}`)
    expect(new Set(keys).size).toBe(12)
    expect(runs.reduce((n, r) => n + r.notificationsSent, 0)).toBe(12)
    expect((await allNotes()).every((n) => n.status === "sent" && n.attempts === 1)).toBe(true)
  })

  it("reclaims a notification stuck in 'sending' after its lease expires", async () => {
    const c = clock()
    const { insp } = await seed(c)
    await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, mailer: null, now: c.now, config: cfg })
    // Simulate a run that crashed mid-send
    await t.db
      .update(notifications)
      .set({ status: "sending", attempts: 1, leaseOwner: "00000000-0000-4000-8000-000000000000", leaseExpiresAt: new Date(c.now().getTime() + 60_000) })

    const m = fakeMailer()
    await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, mailer: m.mailer, now: c.now, config: cfg })
    expect(m.sent).toHaveLength(0) // lease still valid: hands off

    c.set(new Date(c.now().getTime() + 2 * 60_000))
    await runMonitoring({ db: t.db, trigger: "test", inspect: insp.inspect, mailer: m.mailer, now: c.now, config: cfg })
    expect(m.sent).toHaveLength(1)
    expect((await allNotes())[0]).toMatchObject({ status: "sent", attempts: 2 })
  })
})
