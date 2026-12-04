import { NextResponse } from "next/server"

/**
 * Minimal in-memory fixed-window rate limiter.
 *
 * Good enough for a single server / container. On serverless platforms each
 * instance keeps its own counters, so treat it as a soft limit there and put a
 * shared store (Redis, Upstash, etc.) behind it if you need hard guarantees.
 */
const buckets = new Map<string, { count: number; resetAt: number }>()

function clientIp(request: Request): string {
  const fwd = request.headers.get("x-forwarded-for")
  if (fwd) return fwd.split(",")[0].trim()
  return request.headers.get("x-real-ip") || "unknown"
}

/**
 * Returns a 429 response when the caller is over the limit, otherwise null.
 * `limit` requests per `windowMs` per client IP, tracked separately per `name`.
 */
export function rateLimit(
  request: Request,
  name: string,
  limit: number,
  windowMs = 60_000,
): NextResponse | null {
  const now = Date.now()
  const key = `${name}:${clientIp(request)}`
  const bucket = buckets.get(key)

  if (!bucket || bucket.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs })
  } else if (bucket.count >= limit) {
    const retryAfter = Math.ceil((bucket.resetAt - now) / 1000)
    return NextResponse.json(
      { error: `Too many requests. Please try again in ${retryAfter}s.` },
      { status: 429, headers: { "Retry-After": String(retryAfter) } },
    )
  } else {
    bucket.count++
  }

  // Opportunistic cleanup so the map can't grow forever
  if (buckets.size > 10_000) {
    for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k)
  }
  return null
}

/** Read a positive integer from an env var, falling back to a default. */
export function envLimit(name: string, fallback: number): number {
  const n = Number(process.env[name])
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback
}
