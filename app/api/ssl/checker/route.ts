import { NextResponse } from "next/server"
import tls from "node:tls"
import net from "node:net"
import { lookup } from "node:dns/promises"
import { X509Certificate } from "node:crypto"
import { isValidDomain, normalizeDomain } from "@/lib/domain"
import { envLimit, rateLimit } from "@/lib/rate-limit"

export const runtime = "nodejs"

type Status = "valid" | "expired" | "invalid"

interface SSLResult {
  status: Status
  issuer: string
  subject: string
  validFrom: string
  expiryDate: string
  daysRemaining: number
  tlsVersion: string
  grade: string
  serialNumber: string
  signatureAlgorithm: string
  keyInfo: string
  hostnameMatch: boolean
  ipAddress: string
  subjectAlternativeNames: string[]
  warnings: string[]
  error?: string
}

/* ------------------------------------------------------------------ */
/* SSRF protection: never let the checker probe internal networks.     */
/* ------------------------------------------------------------------ */

const blocked = new net.BlockList()
for (const [addr, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const) {
  blocked.addSubnet(addr, prefix, "ipv4")
}
for (const [addr, prefix] of [
  ["::", 128],
  ["::1", 128],
  ["fc00::", 7],
  ["fe80::", 10],
  ["ff00::", 8],
] as const) {
  blocked.addSubnet(addr, prefix, "ipv6")
}

function isPublicAddress(address: string, family: number): boolean {
  // Unwrap IPv4-mapped IPv6 (::ffff:10.0.0.1)
  const mapped = address.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i)
  if (mapped) return !blocked.check(mapped[1], "ipv4")
  return !blocked.check(address, family === 6 ? "ipv6" : "ipv4")
}

/* ------------------------------------------------------------------ */

function failure(error: string, ipAddress = "N/A"): SSLResult {
  return {
    status: "invalid",
    issuer: "N/A",
    subject: "N/A",
    validFrom: "N/A",
    expiryDate: "N/A",
    daysRemaining: 0,
    tlsVersion: "N/A",
    grade: "F",
    serialNumber: "N/A",
    signatureAlgorithm: "N/A",
    keyInfo: "N/A",
    hostnameMatch: false,
    ipAddress,
    subjectAlternativeNames: [],
    warnings: [],
    error,
  }
}

function pickName(field: unknown): string {
  if (!field || typeof field !== "object") return "Unknown"
  const f = field as Record<string, string | string[] | undefined>
  const val = f.O || f.CN
  if (Array.isArray(val)) return val.join(", ")
  return val || "Unknown"
}

/** e.g. "ecdsa-with-SHA256". Recent Node versions expose this on X509Certificate. */
function signatureAlgorithm(raw: Buffer | undefined): string {
  try {
    if (!raw) return "Unknown"
    const x = new X509Certificate(raw) as X509Certificate & { signatureAlgorithm?: string }
    return x.signatureAlgorithm || "Unknown"
  } catch {
    return "Unknown"
  }
}

function formatDate(d: Date) {
  return d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })
}

function checkSSLCertificate(domain: string, ip: string, port = 443, timeout = 10_000): Promise<SSLResult> {
  return new Promise((resolve) => {
    let settled = false
    const done = (r: SSLResult) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(r)
    }

    // Connect to the IP we already vetted (prevents DNS-rebinding tricks),
    // while still sending SNI + verifying against the real hostname.
    const socket = tls.connect({
      host: ip,
      port,
      servername: domain,
      rejectUnauthorized: false, // we want details even for broken certs
      timeout,
    })

    socket.once("secureConnect", () => {
      const cert = socket.getPeerCertificate(false)
      const protocol = socket.getProtocol() || "Unknown"

      if (!cert || Object.keys(cert).length === 0) {
        return done(failure("No SSL certificate presented by the server", ip))
      }

      const now = Date.now()
      const validTo = new Date(cert.valid_to)
      const validFrom = new Date(cert.valid_from)
      const daysRemaining = Math.ceil((validTo.getTime() - now) / 86_400_000)
      const hostnameMatch = !tls.checkServerIdentity(domain, cert)
      const authError = socket.authorizationError ? String(socket.authorizationError) : undefined

      const warnings: string[] = []
      let status: Status = "valid"
      if (daysRemaining <= 0) status = "expired"
      else if (!socket.authorized || validFrom.getTime() > now) status = "invalid"

      if (!hostnameMatch) warnings.push(`Certificate is not valid for ${domain}`)
      if (protocol === "TLSv1" || protocol === "TLSv1.1") {
        warnings.push(`Server negotiated outdated ${protocol}; enable TLS 1.2 or 1.3`)
      }
      if (cert.bits && !cert.asn1Curve && cert.bits < 2048) {
        warnings.push(`Weak RSA key (${cert.bits} bits); use at least 2048 bits`)
      }
      if (status === "valid" && daysRemaining < 30) {
        warnings.push(`Certificate expires in ${daysRemaining} day${daysRemaining === 1 ? "" : "s"} — renew soon`)
      }

      // Grade: start from the best and knock it down for each problem
      let grade = protocol === "TLSv1.3" ? "A+" : "A"
      if (status !== "valid") grade = "F"
      else if (warnings.some((w) => w.includes("outdated") || w.includes("Weak"))) grade = "C"
      else if (daysRemaining < 15) grade = "B"

      const sans = cert.subjectaltname
        ? cert.subjectaltname
            .split(",")
            .map((s) => s.trim().replace(/^(DNS|IP Address):/, ""))
            .filter(Boolean)
        : []

      const keyInfo = cert.asn1Curve
        ? `ECDSA ${cert.nistCurve || cert.asn1Curve}`
        : cert.bits
          ? `RSA ${cert.bits}-bit`
          : "Unknown"

      done({
        status,
        issuer: pickName(cert.issuer),
        subject: pickName(cert.subject),
        validFrom: formatDate(validFrom),
        expiryDate: formatDate(validTo),
        daysRemaining: Math.max(0, daysRemaining),
        tlsVersion: protocol,
        grade,
        serialNumber: cert.serialNumber || "N/A",
        signatureAlgorithm: signatureAlgorithm(cert.raw),
        keyInfo,
        hostnameMatch,
        ipAddress: ip,
        subjectAlternativeNames: sans,
        warnings,
        error: authError,
      })
    })

    socket.once("timeout", () => done(failure("Connection timed out", ip)))
    socket.once("error", (err) => done(failure(err.message, ip)))
  })
}

export async function POST(request: Request) {
  const limited = rateLimit(request, "checker", envLimit("RATE_LIMIT_CHECKER_PER_MIN", 20))
  if (limited) return limited

  try {
    const body = await request.json().catch(() => ({}))
    const domain = normalizeDomain(body?.domain ?? "", { stripWww: false })

    if (!domain) {
      return NextResponse.json({ error: "Domain is required" }, { status: 400 })
    }
    if (!isValidDomain(domain)) {
      return NextResponse.json({ error: "Invalid domain format" }, { status: 400 })
    }

    let addresses: { address: string; family: number }[]
    try {
      addresses = await lookup(domain, { all: true })
    } catch {
      return NextResponse.json({ error: `Could not resolve ${domain}` }, { status: 400 })
    }

    // Prefer IPv4: many hosts (and many servers running this app) lack working IPv6
    const target = addresses.find((a) => a.family === 4) ?? addresses[0]
    if (!target || addresses.some((a) => !isPublicAddress(a.address, a.family))) {
      return NextResponse.json(
        { error: "This domain resolves to a private or reserved address and cannot be checked" },
        { status: 400 },
      )
    }

    const sslData = await checkSSLCertificate(domain, target.address)

    return NextResponse.json({
      success: true,
      domain,
      ssl: sslData,
      checkedAt: new Date().toISOString(),
    })
  } catch (err) {
    console.error("[ssl-checker] error:", err)
    return NextResponse.json({ error: "Failed to process request" }, { status: 500 })
  }
}
