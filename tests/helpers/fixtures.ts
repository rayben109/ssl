import type { InspectFailure, InspectResult, InspectSuccess } from "@/lib/ssl/inspect"
import type { InspectFn } from "@/lib/monitoring/run"
import type { EmailMessage, Mailer, SendResult } from "@/lib/email/mailer"

export const DAY = 86_400_000

/** A controllable clock. */
export function clock(start = new Date("2027-01-01T06:00:00Z")) {
  let t = start.getTime()
  return {
    now: () => new Date(t),
    advanceDays(days: number) {
      t += days * DAY
    },
    set(d: Date) {
      t = d.getTime()
    },
  }
}

export function certResult(
  hostname: string,
  opts: { validTo: Date; fingerprint?: string; issuer?: string; chainTrusted?: boolean; hostnameMatch?: boolean; serverWarning?: string },
): InspectSuccess {
  const fingerprintSha256 = opts.fingerprint ?? "AA:" + hostname.length.toString(16).padStart(2, "0")
  return {
    ok: true,
    hostname,
    port: 443,
    ipAddress: "93.184.215.14",
    tlsVersion: "TLSv1.3",
    chainTrusted: opts.chainTrusted ?? true,
    hostnameMatch: opts.hostnameMatch ?? true,
    certificate: {
      subject: hostname,
      issuer: opts.issuer ?? "Let's Encrypt",
      serialNumber: "01",
      fingerprintSha256,
      validFrom: new Date(opts.validTo.getTime() - 90 * DAY),
      validTo: opts.validTo,
      subjectAlternativeNames: [hostname],
      keyInfo: "RSA 2048-bit",
      signatureAlgorithm: "sha256WithRSAEncryption",
      keyBits: 2048,
      isEcKey: false,
    },
    durationMs: 5,
    servers: [{ ipAddress: "93.184.215.14", ok: true, validTo: opts.validTo, fingerprintSha256 }],
    ...(opts.serverWarning ? { serverWarning: opts.serverWarning } : {}),
  }
}

export function failure(hostname: string, code: InspectFailure["code"], message: string = code): InspectFailure {
  return { ok: false, hostname, port: 443, code, message, durationMs: 5 }
}

/** An inspect function backed by a mutable map of hostname -> result. */
export function fakeInspector(initial: Record<string, InspectResult> = {}, delayMs = 0) {
  const results = new Map(Object.entries(initial))
  const calls: string[] = []
  const inspect: InspectFn = async (hostname) => {
    calls.push(hostname)
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs))
    const r = results.get(hostname)
    if (!r) throw new Error(`no fixture for ${hostname}`)
    return r
  }
  return { inspect, calls, set: (h: string, r: InspectResult) => results.set(h, r) }
}

/** A mailer that records messages and replays scripted results. */
export function fakeMailer(script: (msg: EmailMessage, n: number) => SendResult | Promise<SendResult> = () => ({
  ok: true,
  messageId: `<${Math.random().toString(36).slice(2)}@test>`,
  response: "250 OK",
}), delayMs = 0) {
  const sent: EmailMessage[] = []
  const mailer: Mailer = {
    async send(msg) {
      sent.push(msg)
      if (delayMs) await new Promise((r) => setTimeout(r, delayMs))
      return script(msg, sent.length)
    },
    async verify() {},
    close() {},
  }
  return { mailer, sent }
}
