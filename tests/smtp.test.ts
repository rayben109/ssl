/**
 * Exercises the real nodemailer transport against a local mock SMTP server
 * (smtp-server), so acceptance/rejection handling is tested end to end.
 */
import type { AddressInfo } from "node:net"
import { SMTPServer } from "smtp-server"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createSmtpMailer, getSmtpConfig, isPermanentSmtpError, isSmtpConfigured, parseFromAddress } from "@/lib/email/mailer"
import { renderExpiryEmail } from "@/lib/email/templates"
import { closedPort } from "./helpers/servers"

interface Received {
  from: string
  to: string[]
  raw: string
}

const received: Received[] = []
let server: SMTPServer
let port: number

beforeAll(async () => {
  server = new SMTPServer({
    authOptional: true,
    disabledCommands: ["STARTTLS"],
    logger: false,
    onAuth(auth, _session, cb) {
      if (auth.username === "user" && auth.password === "pass") return cb(null, { user: "user" })
      cb(Object.assign(new Error("Invalid credentials"), { responseCode: 535 }))
    },
    onRcptTo(address, _session, cb) {
      if (address.address.startsWith("reject")) {
        return cb(Object.assign(new Error("Mailbox unavailable"), { responseCode: 550 }))
      }
      if (address.address.startsWith("busy")) {
        return cb(Object.assign(new Error("Try again later"), { responseCode: 451 }))
      }
      cb()
    },
    onData(stream, session, cb) {
      let raw = ""
      stream.on("data", (c) => (raw += c.toString()))
      stream.on("end", () => {
        received.push({
          from: session.envelope.mailFrom ? session.envelope.mailFrom.address : "",
          to: session.envelope.rcptTo.map((r) => r.address),
          raw,
        })
        cb(null, "Queued as TEST123")
      })
    },
  })
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r))
  port = (server.server.address() as AddressInfo).port
})

afterAll(async () => {
  await new Promise<void>((r) => server.close(() => r()))
})

const mailer = (overrides: Partial<Parameters<typeof createSmtpMailer>[0]> = {}) =>
  createSmtpMailer({
    host: "127.0.0.1",
    port,
    secure: false,
    user: "user",
    password: "pass",
    fromName: "SSL Monitor",
    fromEmail: "alerts@monitor.test",
    allowInsecureTls: true,
    ...overrides,
  })

const email = renderExpiryEmail({
  hostname: "shop.example",
  issuer: "Let's Encrypt",
  validTo: new Date("2027-03-01T00:00:00Z"),
  daysRemaining: 7,
  thresholdDays: 7,
  severity: "warning",
})

describe("SMTP mailer (mock SMTP server)", () => {
  it("reports success only when the server accepts the message", async () => {
    const m = mailer()
    const r = await m.send({ to: "ops@example.com", ...email })
    m.close()
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.response).toContain("Queued as TEST123")
    expect(r.messageId).toMatch(/^<.+@.+>$/)

    const msg = received.at(-1)!
    expect(msg.to).toEqual(["ops@example.com"])
    expect(msg.from).toBe("alerts@monitor.test")
    expect(msg.raw).toContain("shop.example")
    expect(msg.raw).toMatch(/Content-Type: text\/plain/i)
    expect(msg.raw).toMatch(/Content-Type: text\/html/i)
  })

  it("treats a 550 recipient rejection as a permanent failure, not a success", async () => {
    const m = mailer()
    const r = await m.send({ to: "reject@example.com", ...email })
    m.close()
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.permanent).toBe(true)
  })

  it("treats a 451 deferral as retryable", async () => {
    const m = mailer()
    const r = await m.send({ to: "busy@example.com", ...email })
    m.close()
    expect(r).toMatchObject({ ok: false, permanent: false })
  })

  it("treats bad credentials as a failure (retryable once config is fixed)", async () => {
    const m = mailer({ password: "wrong" })
    const r = await m.send({ to: "ops@example.com", ...email })
    m.close()
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.error).toMatch(/EAUTH/)
    // 535 is a 5xx code, but it's a configuration problem: retry once fixed
    expect(r.permanent).toBe(false)
  })

  it("treats an unreachable server as a retryable failure", async () => {
    const m = mailer({ port: await closedPort() })
    const r = await m.send({ to: "ops@example.com", ...email })
    m.close()
    expect(r).toMatchObject({ ok: false, permanent: false })
  })

  it("refuses to send in plaintext when STARTTLS is required but unavailable (retryable)", async () => {
    const m = mailer({ allowInsecureTls: false, requireTls: true })
    const r = await m.send({ to: "ops@example.com", ...email })
    m.close()
    expect(r).toMatchObject({ ok: false, permanent: false })
    if (!r.ok) expect(r.error).toMatch(/ETLS/)
  })

  it("verify() succeeds against a reachable server", async () => {
    const m = mailer()
    await expect(m.verify()).resolves.toBeUndefined()
    m.close()
  })
})

describe("SMTP configuration", () => {
  it("reads all SMTP_* variables", () => {
    const env = {
      SMTP_HOST: "smtp.example.com",
      SMTP_PORT: "465",
      SMTP_USER: "u",
      SMTP_PASSWORD: "p",
      SMTP_FROM_NAME: "Alerts",
      SMTP_FROM_EMAIL: "alerts@example.com",
    }
    expect(getSmtpConfig(env)).toMatchObject({ host: "smtp.example.com", port: 465, secure: true, user: "u", fromName: "Alerts" })
    expect(getSmtpConfig({ ...env, SMTP_PORT: "587" }).secure).toBe(false)
    expect(getSmtpConfig({ ...env, SMTP_SECURE: "true", SMTP_PORT: "2465" }).secure).toBe(true)
    expect(getSmtpConfig(env).requireTls).toBe(true)
    expect(getSmtpConfig({ ...env, SMTP_REQUIRE_TLS: "false" }).requireTls).toBe(false)
  })

  it("accepts SMTP_FROM as the sender, with or without a display name", () => {
    const base = { SMTP_HOST: "smtp.example.com" }
    expect(getSmtpConfig({ ...base, SMTP_FROM: "alerts@example.com" })).toMatchObject({ fromEmail: "alerts@example.com" })
    expect(getSmtpConfig({ ...base, SMTP_FROM: "Codeeit SSL <alerts@example.com>" })).toMatchObject({
      fromEmail: "alerts@example.com",
      fromName: "Codeeit SSL",
    })
    expect(getSmtpConfig({ ...base, SMTP_FROM: '"Ops, Team" <ops@example.com>' })).toMatchObject({
      fromEmail: "ops@example.com",
      fromName: "Ops, Team",
    })
    expect(isSmtpConfigured({ ...base, SMTP_FROM: "alerts@example.com" })).toBe(true)
  })

  it("prefers SMTP_FROM_EMAIL / SMTP_FROM_NAME over SMTP_FROM", () => {
    const cfg = getSmtpConfig({
      SMTP_HOST: "smtp.example.com",
      SMTP_FROM: "Old Name <old@example.com>",
      SMTP_FROM_EMAIL: "new@example.com",
      SMTP_FROM_NAME: "New Name",
    })
    expect(cfg).toMatchObject({ fromEmail: "new@example.com", fromName: "New Name" })
    // Name from SMTP_FROM is still used when only the email is overridden
    expect(
      getSmtpConfig({ SMTP_HOST: "h", SMTP_FROM: "Kept Name <old@example.com>", SMTP_FROM_EMAIL: "new@example.com" }),
    ).toMatchObject({ fromEmail: "new@example.com", fromName: "Kept Name" })
  })

  it("rejects an SMTP_FROM without a valid address instead of sending from it", () => {
    expect(isSmtpConfigured({ SMTP_HOST: "h", SMTP_FROM: "Codeeit SSL" })).toBe(false)
    expect(() => getSmtpConfig({ SMTP_HOST: "h", SMTP_FROM: "not-an-email" })).toThrow(/SMTP_FROM is not a valid address/)
    expect(parseFromAddress("Name <bad>")).toBeNull()
    expect(parseFromAddress("")).toBeNull()
  })

  it("is not configured without host and from address", () => {
    expect(isSmtpConfigured({})).toBe(false)
    expect(() => getSmtpConfig({ SMTP_HOST: "x" })).toThrow(/SMTP_FROM_EMAIL or SMTP_FROM/)
  })

  it("classifies SMTP reply codes", () => {
    expect(isPermanentSmtpError({ responseCode: 550 })).toBe(true)
    expect(isPermanentSmtpError({ responseCode: 421 })).toBe(false)
    expect(isPermanentSmtpError({ code: "ECONNECTION" })).toBe(false)
    expect(isPermanentSmtpError({ code: "EENVELOPE", responseCode: 550 })).toBe(true)
    // Infrastructure errors stay retryable even when the server used a 5xx code
    expect(isPermanentSmtpError({ code: "ETLS", responseCode: 500 })).toBe(false)
    expect(isPermanentSmtpError({ code: "EAUTH", responseCode: 535 })).toBe(false)
  })
})
