import { describe, expect, it } from "vitest"
import { renderExpiryEmail } from "@/lib/email/templates"
import { DEFAULT_THRESHOLDS, parseThresholds } from "@/lib/monitoring/config"
import { redact } from "@/lib/monitoring/logger"
import { maskEmail, retryDelayMs } from "@/lib/monitoring/notifications"
import { currentThreshold, severityFor, statusFor } from "@/lib/monitoring/thresholds"
import { daysUntil } from "@/lib/ssl/inspect"

const T = [...DEFAULT_THRESHOLDS]

describe("expiry thresholds", () => {
  it.each([
    [90, null],
    [31, null],
    [30, 30],
    [20, 30],
    [15, 30],
    [14, 14],
    [8, 14],
    [7, 7],
    [4, 7],
    [3, 3],
    [2, 3],
    [1, 1],
    [0, 0],
    [-5, 0],
  ])("%i days remaining -> threshold %s", (days, expected) => {
    expect(currentThreshold(days, T)).toBe(expected)
  })

  it("only uses configured thresholds", () => {
    expect(currentThreshold(10, [5, 0])).toBeNull()
    expect(currentThreshold(-1, [30, 7])).toBeNull() // no "expired" threshold configured
  })

  it("maps thresholds to severity", () => {
    expect([30, 14, 7, 3, 1, 0].map(severityFor)).toEqual(["info", "warning", "warning", "critical", "critical", "expired"])
  })

  it("computes days remaining, rounding partial days up", () => {
    const now = new Date("2027-01-01T00:00:00Z")
    expect(daysUntil(new Date("2027-01-31T00:00:00Z"), now)).toBe(30)
    expect(daysUntil(new Date("2027-01-01T03:00:00Z"), now)).toBe(1)
    expect(daysUntil(new Date("2026-12-31T23:00:00Z"), now)).toBe(0)
  })

  it("derives status, with errors never reaching this function", () => {
    const base = { chainTrusted: true, hostnameMatch: true, notYetValid: false, expiringWindowDays: 30 }
    expect(statusFor({ ...base, daysRemaining: 60 })).toBe("valid")
    expect(statusFor({ ...base, daysRemaining: 20 })).toBe("expiring")
    expect(statusFor({ ...base, daysRemaining: 0 })).toBe("expired")
    expect(statusFor({ ...base, daysRemaining: 60, hostnameMatch: false })).toBe("invalid")
    expect(statusFor({ ...base, daysRemaining: 60, chainTrusted: false })).toBe("invalid")
  })

  it("parses NOTIFY_THRESHOLDS", () => {
    expect(parseThresholds("1, 7,30,expired")).toEqual([30, 7, 1, 0])
    expect(parseThresholds(undefined)).toEqual(T)
    expect(parseThresholds("abc,-3")).toEqual(T)
  })
})

describe("retry backoff", () => {
  it("doubles each attempt and caps at 24h", () => {
    expect([1, 2, 3, 4].map((a) => retryDelayMs(a, 15) / 60_000)).toEqual([15, 30, 60, 120])
    expect(retryDelayMs(20, 15)).toBe(24 * 60 * 60_000)
  })
})

describe("email template", () => {
  const base = {
    hostname: "shop.example",
    issuer: "Let's Encrypt",
    validTo: new Date("2027-03-01T12:00:00Z"),
    daysRemaining: 3,
    thresholdDays: 3,
    severity: "critical" as const,
  }

  it("includes domain, issuer, expiry, remaining days, severity and action in both parts", () => {
    const e = renderExpiryEmail(base)
    expect(e.subject).toBe("[Critical] SSL certificate for shop.example expires in 3 days")
    for (const part of [e.text, e.html]) {
      expect(part).toContain("shop.example")
      expect(part).toMatch(/Let(&#39;|')s Encrypt/)
      expect(part).toContain("March 1, 2027")
      expect(part).toContain("3 days")
      expect(part).toContain("Critical")
      expect(part).toContain("Renew and install a new certificate today")
    }
  })

  it("uses expired wording", () => {
    const e = renderExpiryEmail({ ...base, daysRemaining: 0, thresholdDays: 0, severity: "expired" })
    expect(e.subject).toBe("[Expired] SSL certificate for shop.example has expired")
  })

  it("escapes HTML from certificate fields", () => {
    const e = renderExpiryEmail({ ...base, issuer: '<script>alert("x")</script>' })
    expect(e.html).not.toContain("<script>")
    expect(e.html).toContain("&lt;script&gt;")
  })
})

describe("log redaction", () => {
  it("redacts secret-looking keys and embedded secrets", () => {
    const out = redact({
      smtpPassword: "hunter2",
      authorization: "Bearer abc",
      nested: { CRON_SECRET: "s3cret", ok: "visible" },
      url: "postgres://admin:topsecret@db.example.com/app",
      header: "Bearer eyJhbGciOi.payload.sig",
      pem: "x -----BEGIN PRIVATE KEY-----\nMIIE\n-----END PRIVATE KEY----- y",
    }) as Record<string, unknown>
    const json = JSON.stringify(out)
    for (const secret of ["hunter2", "s3cret", "topsecret", "eyJhbGciOi", "MIIE"]) {
      expect(json).not.toContain(secret)
    }
    expect(json).toContain("visible")
  })

  it("masks recipient emails", () => {
    expect(maskEmail("alice@example.com")).toBe("a***@example.com")
  })
})
