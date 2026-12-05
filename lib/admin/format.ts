/** Display helpers shared by admin pages. All times render in UTC. */

export function formatDateTime(d: Date | string | null | undefined): string {
  if (!d) return "—"
  return new Date(d).toLocaleString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
  }) + " UTC"
}

export function formatDate(d: Date | string | null | undefined): string {
  if (!d) return "—"
  return new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" })
}

export function relativeTime(d: Date | string | null | undefined, now = Date.now()): string {
  if (!d) return "never"
  const diff = new Date(d).getTime() - now
  const abs = Math.abs(diff)
  const units: [number, string][] = [
    [86_400_000, "day"],
    [3_600_000, "hour"],
    [60_000, "minute"],
  ]
  for (const [ms, name] of units) {
    if (abs >= ms) {
      const n = Math.round(abs / ms)
      const label = `${n} ${name}${n === 1 ? "" : "s"}`
      return diff < 0 ? `${label} ago` : `in ${label}`
    }
  }
  return diff < 0 ? "just now" : "in under a minute"
}
