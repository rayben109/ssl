/** Records product usage from the public tools. Never throws: analytics must not break a request. */
import type { Db } from "@/lib/db/client"
import { type UsageEventType, usageEvents } from "@/lib/db/schema"
import { createLogger } from "@/lib/monitoring/logger"

const log = createLogger({ component: "usage" })

export async function recordUsage(
  db: Db | null,
  type: UsageEventType,
  domain: string | null,
  userId: string | null = null,
  now = new Date(),
): Promise<void> {
  if (!db) return
  try {
    await db.insert(usageEvents).values({ type, domain: domain?.slice(0, 253) ?? null, userId, createdAt: now })
  } catch (err) {
    log.warn("usage.record_failed", { type, error: err instanceof Error ? err.message : String(err) })
  }
}
