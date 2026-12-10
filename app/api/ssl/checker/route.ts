import { NextResponse } from "next/server"
import { isValidDomain, normalizeDomain } from "@/lib/domain"
import { envLimit, rateLimit } from "@/lib/rate-limit"
import { daysUntil, inspectCertificate, type InspectResult } from "@/lib/ssl/inspect"
import { trackUsage } from "@/lib/accounts/request"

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

function formatDate(d: Date) {
  return d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })
}

/** Turn a raw inspection into the checker's graded, user-facing report. */
function toReport(r: InspectResult): SSLResult {
  if (!r.ok) {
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
      ipAddress: r.ipAddress ?? "N/A",
      subjectAlternativeNames: [],
      warnings: [],
      error: r.message,
    }
  }

  const cert = r.certificate
  const now = new Date()
  const days = daysUntil(cert.validTo, now)
  const warnings: string[] = []

  let status: Status = "valid"
  if (days <= 0) status = "expired"
  else if (!r.chainTrusted || !r.hostnameMatch || cert.validFrom > now) status = "invalid"

  if (!r.hostnameMatch) warnings.push(`Certificate is not valid for ${r.hostname}`)
  if (r.tlsVersion === "TLSv1" || r.tlsVersion === "TLSv1.1") {
    warnings.push(`Server negotiated outdated ${r.tlsVersion}; enable TLS 1.2 or 1.3`)
  }
  if (!cert.isEcKey && cert.keyBits && cert.keyBits < 2048) {
    warnings.push(`Weak RSA key (${cert.keyBits} bits); use at least 2048 bits`)
  }
  if (r.serverWarning) {
    warnings.push(`This domain points to more than one server. ${r.serverWarning}. Remove the old DNS record or renew every server.`)
  }
  if (status === "valid" && days < 30) {
    warnings.push(`Certificate expires in ${days} day${days === 1 ? "" : "s"} — renew soon`)
  }

  let grade = r.tlsVersion === "TLSv1.3" ? "A+" : "A"
  if (status !== "valid") grade = "F"
  else if (warnings.some((w) => w.includes("outdated") || w.includes("Weak"))) grade = "C"
  else if (days < 15) grade = "B"

  return {
    status,
    issuer: cert.issuer,
    subject: cert.subject,
    validFrom: formatDate(cert.validFrom),
    expiryDate: formatDate(cert.validTo),
    daysRemaining: Math.max(0, days),
    tlsVersion: r.tlsVersion,
    grade,
    serialNumber: cert.serialNumber || "N/A",
    signatureAlgorithm: cert.signatureAlgorithm,
    keyInfo: cert.keyInfo,
    hostnameMatch: r.hostnameMatch,
    ipAddress: r.ipAddress,
    subjectAlternativeNames: cert.subjectAlternativeNames,
    warnings,
    error: r.authorizationError,
  }
}

export async function POST(request: Request) {
  const limited = rateLimit(request, "checker", envLimit("RATE_LIMIT_CHECKER_PER_MIN", 20))
  if (limited) return limited

  try {
    const body = await request.json().catch(() => ({}))
    const domain = normalizeDomain(body?.domain ?? "")

    if (!domain) {
      return NextResponse.json({ error: "Domain is required" }, { status: 400 })
    }
    if (!isValidDomain(domain)) {
      return NextResponse.json({ error: "Invalid domain format" }, { status: 400 })
    }

    const result = await inspectCertificate(domain, { timeoutMs: 10_000 })

    // Keep the previous API contract: lookup problems are request errors
    if (!result.ok && result.code === "DNS_FAILURE") {
      return NextResponse.json({ error: `Could not resolve ${domain}` }, { status: 400 })
    }
    if (!result.ok && result.code === "BLOCKED_ADDRESS") {
      return NextResponse.json(
        { error: "This domain resolves to a private or reserved address and cannot be checked" },
        { status: 400 },
      )
    }

    await trackUsage("ssl_check", domain)

    return NextResponse.json({
      success: true,
      domain,
      ssl: toReport(result),
      checkedAt: new Date().toISOString(),
    })
  } catch (err) {
    console.error("[ssl-checker] error:", err)
    return NextResponse.json({ error: "Failed to process request" }, { status: 500 })
  }
}
