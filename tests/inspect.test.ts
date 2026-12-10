import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { isPublicAddress } from "@/lib/ssl/address-policy"
import { inspectCertificate, type LookupFn } from "@/lib/ssl/inspect"
import { createCA, createLeaf, type TestCA } from "./helpers/certs"
import { closedPort, startBlackholeServer, startTlsServer, type RunningServer } from "./helpers/servers"

const DAY = 86_400_000
const HOST = "secure.test.example"

// Fixtures run on 127.0.0.1, so tests resolve hostnames to loopback and use a
// policy that allows loopback only. The *default* policy is exercised separately.
const toLoopback: LookupFn = async () => [{ address: "127.0.0.1", family: 4 }]
const allowLoopback = (ip: string) => ip === "127.0.0.1"

let ca: TestCA
const servers: RunningServer[] = []
let valid: RunningServer, expired: RunningServer, mismatch: RunningServer, untrusted: RunningServer

beforeAll(async () => {
  ca = createCA()
  const now = Date.now()
  const v = createLeaf(ca, { commonName: HOST, notAfter: new Date(now + 60 * DAY) })
  const e = createLeaf(ca, { commonName: HOST, notBefore: new Date(now - 100 * DAY), notAfter: new Date(now - 2 * DAY) })
  const m = createLeaf(ca, { commonName: "other.example", notAfter: new Date(now + 60 * DAY) })
  const otherCa = createCA()
  const u = createLeaf(otherCa, { commonName: HOST, notAfter: new Date(now + 60 * DAY) })
  valid = await startTlsServer(v.cert, v.key)
  expired = await startTlsServer(e.cert, e.key)
  mismatch = await startTlsServer(m.cert, m.key)
  untrusted = await startTlsServer(u.cert, u.key)
  servers.push(valid, expired, mismatch, untrusted)
})

afterAll(async () => {
  await Promise.all(servers.map((s) => s.close()))
})

const opts = (port: number) => ({ port, lookup: toLoopback, addressPolicy: allowLoopback, ca: ca.pem, timeoutMs: 5_000 })

describe("inspectCertificate — certificate verdicts", () => {
  it("reads a valid, trusted certificate", async () => {
    const r = await inspectCertificate(HOST, opts(valid.port))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.chainTrusted).toBe(true)
    expect(r.hostnameMatch).toBe(true)
    expect(r.authorizationError).toBeUndefined()
    expect(r.certificate.issuer).toBe("Test CA Org")
    expect(r.certificate.fingerprintSha256).toMatch(/^([0-9A-F]{2}:){31}[0-9A-F]{2}$/)
    expect(r.certificate.validTo.getTime()).toBeGreaterThan(Date.now() + 59 * DAY)
    expect(r.certificate.subjectAlternativeNames).toContain(HOST)
    expect(r.ipAddress).toBe("127.0.0.1")
  })

  it("detects an expired certificate (still returns its details)", async () => {
    const r = await inspectCertificate(HOST, opts(expired.port))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.certificate.validTo.getTime()).toBeLessThan(Date.now())
    expect(r.chainTrusted).toBe(false)
    expect(r.authorizationError).toBe("CERT_HAS_EXPIRED")
  })

  it("detects a hostname mismatch while keeping chain trust separate", async () => {
    const r = await inspectCertificate(HOST, opts(mismatch.port))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.hostnameMatch).toBe(false)
    expect(r.chainTrusted).toBe(true)
    expect(r.authorizationError).toBe("ERR_TLS_CERT_ALTNAME_INVALID")
  })

  it("flags a certificate from an untrusted CA", async () => {
    const r = await inspectCertificate(HOST, opts(untrusted.port))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.chainTrusted).toBe(false)
    expect(r.hostnameMatch).toBe(true)
  })
})

describe("inspectCertificate — failures are errors, never certificate verdicts", () => {
  it("reports DNS failures", async () => {
    const lookup: LookupFn = async () => {
      throw Object.assign(new Error("getaddrinfo ENOTFOUND"), { code: "ENOTFOUND" })
    }
    const r = await inspectCertificate("nope.invalid", { lookup })
    expect(r).toMatchObject({ ok: false, code: "DNS_FAILURE" })
  })

  it("reports a DNS lookup that hangs as a timeout", async () => {
    const lookup: LookupFn = () => new Promise(() => {})
    const r = await inspectCertificate("slow.example", { lookup, timeoutMs: 300 })
    expect(r).toMatchObject({ ok: false, code: "TIMEOUT" })
  })

  it("times out a server that accepts TCP but never completes the handshake", async () => {
    const hole = await startBlackholeServer()
    try {
      const started = Date.now()
      const r = await inspectCertificate(HOST, { ...opts(hole.port), timeoutMs: 500 })
      expect(r).toMatchObject({ ok: false, code: "TIMEOUT", ipAddress: "127.0.0.1" })
      expect(Date.now() - started).toBeLessThan(3_000)
    } finally {
      await hole.close()
    }
  })

  it("reports a refused connection", async () => {
    const r = await inspectCertificate(HOST, opts(await closedPort()))
    expect(r).toMatchObject({ ok: false, code: "CONNECTION_FAILED" })
  })
})

describe("SSRF protection", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.5.4",
    "192.168.1.1",
    "169.254.169.254", // cloud metadata
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "fd00::1",
    "fe80::1",
    "::ffff:10.0.0.1", // IPv4-mapped private
    "not-an-ip",
  ])("blocks %s", (ip) => {
    expect(isPublicAddress(ip)).toBe(false)
  })

  it.each(["93.184.215.14", "1.1.1.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"])("allows public %s", (ip) => {
    expect(isPublicAddress(ip)).toBe(true)
  })

  it("refuses a hostname that resolves to a private address (default policy)", async () => {
    const lookup: LookupFn = async () => [{ address: "10.0.0.5", family: 4 }]
    const r = await inspectCertificate("internal.example", { lookup })
    expect(r).toMatchObject({ ok: false, code: "BLOCKED_ADDRESS" })
  })

  it("refuses when ANY answer is private, even if a public one comes first (rebinding mix)", async () => {
    const lookup: LookupFn = async () => [
      { address: "93.184.215.14", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]
    const r = await inspectCertificate("mixed.example", { lookup })
    expect(r).toMatchObject({ ok: false, code: "BLOCKED_ADDRESS" })
  })

  it("resolves exactly once and connects to the vetted IP (rebinding after the check has no effect)", async () => {
    // First answer is the vetted address; any later lookup would "rebind" to a
    // forbidden internal IP. The inspector must never ask again.
    const lookup = vi.fn<LookupFn>()
    lookup.mockResolvedValueOnce([{ address: "127.0.0.1", family: 4 }])
    lookup.mockResolvedValue([{ address: "10.0.0.99", family: 4 }])

    const r = await inspectCertificate(HOST, { ...opts(valid.port), lookup })
    expect(lookup).toHaveBeenCalledTimes(1)
    expect(r.ok).toBe(true)
    expect(r.ipAddress).toBe("127.0.0.1")
  })
})

describe("inspectCertificate — domains served by several servers", () => {
  // Two servers on the same port but different loopback addresses, like a
  // domain with two A records pointing at an old and a new host.
  const twoServers: LookupFn = async () => [
    { address: "127.0.0.1", family: 4 },
    { address: "127.0.0.2", family: 4 },
  ]
  const allowBoth = (ip: string) => ip === "127.0.0.1" || ip === "127.0.0.2"
  const multi = (port: number) => ({ port, lookup: twoServers, addressPolicy: allowBoth, ca: ca.pem, timeoutMs: 5_000 })

  it("checks every address and reports the soonest expiry, with a warning", async () => {
    const now = Date.now()
    const later = createLeaf(ca, { commonName: HOST, notAfter: new Date(now + 60 * DAY) })
    const sooner = createLeaf(ca, { commonName: HOST, notAfter: new Date(now + 6 * DAY) })
    const a = await startTlsServer(later.cert, later.key)
    const b = await startTlsServer(sooner.cert, sooner.key, { host: "127.0.0.2", port: a.port })
    servers.push(a, b)

    const r = await inspectCertificate(HOST, multi(a.port))
    if (!r.ok) throw new Error(r.message)
    expect(r.ipAddress).toBe("127.0.0.2")
    expect(Math.round((r.certificate.validTo.getTime() - now) / DAY)).toBe(6)
    expect(r.servers.map((s) => s.ipAddress)).toEqual(["127.0.0.1", "127.0.0.2"])
    expect(r.serverWarning).toMatch(/2 servers present different certificates/)
  })

  it("reports success from the reachable server and warns about the other", async () => {
    const v = createLeaf(ca, { commonName: HOST, notAfter: new Date(Date.now() + 60 * DAY) })
    const only = await startTlsServer(v.cert, v.key)
    servers.push(only)

    const r = await inspectCertificate(HOST, multi(only.port))
    if (!r.ok) throw new Error(r.message)
    expect(r.ipAddress).toBe("127.0.0.1")
    expect(r.serverWarning).toMatch(/1 of 2 servers could not be checked \(127\.0\.0\.2/)
  })

  it("has no warning when every server presents the same certificate", async () => {
    const same = createLeaf(ca, { commonName: HOST, notAfter: new Date(Date.now() + 60 * DAY) })
    const a = await startTlsServer(same.cert, same.key)
    const b = await startTlsServer(same.cert, same.key, { host: "127.0.0.2", port: a.port })
    servers.push(a, b)

    const r = await inspectCertificate(HOST, multi(a.port))
    if (!r.ok) throw new Error(r.message)
    expect(r.servers).toHaveLength(2)
    expect(r.serverWarning).toBeUndefined()
  })

  it("prefers a broken certificate over a later expiry", async () => {
    const now = Date.now()
    const good = createLeaf(ca, { commonName: HOST, notAfter: new Date(now + 10 * DAY) })
    const wrongName = createLeaf(ca, { commonName: "other.example", notAfter: new Date(now + 80 * DAY) })
    const a = await startTlsServer(good.cert, good.key)
    const b = await startTlsServer(wrongName.cert, wrongName.key, { host: "127.0.0.2", port: a.port })
    servers.push(a, b)

    const r = await inspectCertificate(HOST, multi(a.port))
    if (!r.ok) throw new Error(r.message)
    expect(r.hostnameMatch).toBe(false)
    expect(r.ipAddress).toBe("127.0.0.2")
  })
})
