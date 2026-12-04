/**
 * The single certificate-inspection implementation used by both the public
 * SSL checker API and the background monitoring engine.
 *
 * Safety properties
 * - DNS is resolved exactly once; every returned address must be public.
 * - The TLS connection goes to the vetted IP (never re-resolved), with SNI set
 *   to the hostname, so a DNS-rebinding answer can't redirect the socket.
 * - A hard deadline covers connect + handshake; the socket is always destroyed.
 * - Only the leaf certificate is materialised (no full chain), keeping memory small.
 */
import { X509Certificate } from "node:crypto"
import { lookup as dnsLookup } from "node:dns/promises"
import tls from "node:tls"
import { isPublicAddress, type AddressPolicy } from "./address-policy"

export type InspectErrorCode =
  | "DNS_FAILURE"
  | "BLOCKED_ADDRESS"
  | "TIMEOUT"
  | "CONNECTION_FAILED"
  | "TLS_ERROR"
  | "NO_CERTIFICATE"

export interface CertificateInfo {
  subject: string
  issuer: string
  serialNumber: string
  fingerprintSha256: string
  validFrom: Date
  validTo: Date
  subjectAlternativeNames: string[]
  keyInfo: string
  signatureAlgorithm: string
  keyBits?: number
  isEcKey: boolean
}

export interface InspectSuccess {
  ok: true
  hostname: string
  port: number
  ipAddress: string
  tlsVersion: string
  /** Chain validates against the trust store (ignores hostname). */
  chainTrusted: boolean
  hostnameMatch: boolean
  /** Node's authorization error code, if any (e.g. CERT_HAS_EXPIRED). */
  authorizationError?: string
  certificate: CertificateInfo
  durationMs: number
}

export interface InspectFailure {
  ok: false
  hostname: string
  port: number
  ipAddress?: string
  code: InspectErrorCode
  message: string
  durationMs: number
}

export type InspectResult = InspectSuccess | InspectFailure

export type LookupFn = (hostname: string) => Promise<{ address: string; family: number }[]>

export interface InspectOptions {
  port?: number
  /** Overall deadline for connect + handshake. */
  timeoutMs?: number
  /** Injectable for tests. Defaults to the OS resolver. */
  lookup?: LookupFn
  /** Injectable for tests. Defaults to blocking private/reserved ranges. */
  addressPolicy?: AddressPolicy
  /** Extra trusted CAs (tests only). */
  ca?: string | string[]
}

const defaultLookup: LookupFn = (hostname) => dnsLookup(hostname, { all: true, verbatim: true })

function pickName(field: unknown): string {
  if (!field || typeof field !== "object") return "Unknown"
  const f = field as Record<string, string | string[] | undefined>
  const val = f.O || f.CN
  if (Array.isArray(val)) return val.join(", ")
  return val || "Unknown"
}

function signatureAlgorithm(raw: Buffer | undefined): string {
  try {
    if (!raw) return "Unknown"
    const x = new X509Certificate(raw) as X509Certificate & { signatureAlgorithm?: string }
    return x.signatureAlgorithm || "Unknown"
  } catch {
    return "Unknown"
  }
}

export async function inspectCertificate(
  hostname: string,
  options: InspectOptions = {},
): Promise<InspectResult> {
  const port = options.port ?? 443
  const timeoutMs = options.timeoutMs ?? 10_000
  const policy = options.addressPolicy ?? isPublicAddress
  const started = Date.now()
  const fail = (code: InspectErrorCode, message: string, ipAddress?: string): InspectFailure => ({
    ok: false,
    hostname,
    port,
    ipAddress,
    code,
    message,
    durationMs: Date.now() - started,
  })

  // 1. Resolve once, with its own deadline
  let addresses: { address: string; family: number }[]
  try {
    addresses = await withDeadline((options.lookup ?? defaultLookup)(hostname), timeoutMs)
  } catch (err) {
    if (err instanceof DeadlineError) return fail("TIMEOUT", `DNS lookup timed out after ${timeoutMs}ms`)
    const code = (err as NodeJS.ErrnoException)?.code
    return fail("DNS_FAILURE", code ? `DNS lookup failed (${code})` : "DNS lookup failed")
  }
  if (!addresses?.length) return fail("DNS_FAILURE", "Domain has no A/AAAA records")

  // 2. Every answer must be allowed — a single private record poisons the set
  const disallowed = addresses.find((a) => !policy(a.address))
  if (disallowed) {
    return fail("BLOCKED_ADDRESS", "Domain resolves to a private or reserved address")
  }
  const target = addresses.find((a) => a.family === 4) ?? addresses[0]

  // 3. TLS handshake against the vetted IP
  const remaining = Math.max(1, timeoutMs - (Date.now() - started))
  return new Promise<InspectResult>((resolve) => {
    let settled = false
    const socket = tls.connect({
      host: target.address,
      port,
      servername: hostname,
      rejectUnauthorized: false,
      ca: options.ca,
    })

    const finish = (result: InspectResult) => {
      if (settled) return
      settled = true
      clearTimeout(deadline)
      socket.destroy()
      resolve(result)
    }

    const deadline = setTimeout(
      () => finish(fail("TIMEOUT", `TLS connection timed out after ${timeoutMs}ms`, target.address)),
      remaining,
    )

    socket.once("secureConnect", () => {
      const cert = socket.getPeerCertificate(false)
      if (!cert || Object.keys(cert).length === 0 || !cert.valid_to) {
        return finish(fail("NO_CERTIFICATE", "Server presented no certificate", target.address))
      }

      const authErr = socket.authorizationError ? String(socket.authorizationError) : undefined
      const hostnameMatch = !tls.checkServerIdentity(hostname, cert)
      // Node only runs the identity check after chain validation succeeds, so an
      // ALTNAME error means the chain itself was fine.
      const chainTrusted = socket.authorized || authErr === "ERR_TLS_CERT_ALTNAME_INVALID"

      const sans = cert.subjectaltname
        ? cert.subjectaltname
            .split(",")
            .map((s) => s.trim().replace(/^(DNS|IP Address):/, ""))
            .filter(Boolean)
        : []
      const isEcKey = Boolean(cert.asn1Curve)
      const keyInfo = isEcKey
        ? `ECDSA ${cert.nistCurve || cert.asn1Curve}`
        : cert.bits
          ? `RSA ${cert.bits}-bit`
          : "Unknown"

      finish({
        ok: true,
        hostname,
        port,
        ipAddress: target.address,
        tlsVersion: socket.getProtocol() || "Unknown",
        chainTrusted,
        hostnameMatch,
        authorizationError: authErr,
        certificate: {
          subject: pickName(cert.subject),
          issuer: pickName(cert.issuer),
          serialNumber: cert.serialNumber || "",
          fingerprintSha256: cert.fingerprint256,
          validFrom: new Date(cert.valid_from),
          validTo: new Date(cert.valid_to),
          subjectAlternativeNames: sans,
          keyInfo,
          signatureAlgorithm: signatureAlgorithm(cert.raw),
          keyBits: cert.bits,
          isEcKey,
        },
        durationMs: Date.now() - started,
      })
    })

    socket.once("error", (err: NodeJS.ErrnoException) => {
      const connectionCodes = ["ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH", "ENETUNREACH", "EPIPE", "ETIMEDOUT"]
      const code = err.code && connectionCodes.includes(err.code) ? "CONNECTION_FAILED" : "TLS_ERROR"
      finish(fail(code, err.code ? `${err.code}: ${err.message}` : err.message, target.address))
    })
    socket.once("close", () => {
      finish(fail("CONNECTION_FAILED", "Connection closed before the TLS handshake completed", target.address))
    })
  })
}

class DeadlineError extends Error {}

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new DeadlineError()), ms)
    }),
  ])
}

/* ------------------------------------------------------------------ */
/* Expiry helpers shared by the checker UI and the monitor             */
/* ------------------------------------------------------------------ */

const DAY_MS = 86_400_000

/** Whole days left, rounded up (a cert expiring in 3h has 1 day left). <= 0 means expired. */
export function daysUntil(validTo: Date, now: Date = new Date()): number {
  // `|| 0` turns -0 (expired less than a day ago) into 0
  return Math.ceil((validTo.getTime() - now.getTime()) / DAY_MS) || 0
}

export function isExpired(validTo: Date, now: Date = new Date()): boolean {
  return validTo.getTime() <= now.getTime()
}

/** Run `fn` over `items` with at most `limit` in flight. */
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++
      results[i] = await fn(items[i])
    }
  })
  await Promise.all(workers)
  return results
}
