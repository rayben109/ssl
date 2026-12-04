import type { DomainStatus, Severity } from "@/lib/db/schema"

/**
 * Which threshold window is the certificate currently in?
 *
 * Thresholds are days-before-expiry (0 = expired). Windows are nested, so we
 * return the *tightest* one entered. Example with [30,14,7,3,1,0]:
 *   45 days -> null, 20 -> 30, 10 -> 14, 1 -> 1, 0 or less -> 0 (expired).
 *
 * Only the tightest window is notified. If checks were missed and a cert jumps
 * from 20 days to 6, the user gets the 7-day email, not a burst of stale ones.
 */
export function currentThreshold(daysRemaining: number, thresholds: number[]): number | null {
  if (daysRemaining <= 0) return thresholds.includes(0) ? 0 : null
  const entered = thresholds.filter((t) => t > 0 && daysRemaining <= t)
  return entered.length ? Math.min(...entered) : null
}

export function severityFor(thresholdDays: number): Severity {
  if (thresholdDays <= 0) return "expired"
  if (thresholdDays <= 3) return "critical"
  if (thresholdDays <= 14) return "warning"
  return "info"
}

/** Status for a successfully inspected certificate. */
export function statusFor(args: {
  daysRemaining: number
  chainTrusted: boolean
  hostnameMatch: boolean
  notYetValid: boolean
  expiringWindowDays: number
}): DomainStatus {
  if (args.daysRemaining <= 0) return "expired"
  if (!args.chainTrusted || !args.hostnameMatch || args.notYetValid) return "invalid"
  if (args.daysRemaining <= args.expiringWindowDays) return "expiring"
  return "valid"
}

export function thresholdLabel(thresholdDays: number): string {
  if (thresholdDays <= 0) return "expired"
  return `${thresholdDays} day${thresholdDays === 1 ? "" : "s"}`
}
