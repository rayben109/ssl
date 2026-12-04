/** Monitoring configuration, read from the environment with safe defaults. */

function int(name: string, fallback: number, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}): number {
  const raw = process.env[name]
  if (raw === undefined || raw === "") return fallback
  const n = Number(raw)
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.floor(n)))
}

export const DEFAULT_THRESHOLDS = [30, 14, 7, 3, 1, 0] as const

/** Parse "30,14,7,3,1,0" (0 = expired). Invalid input falls back to the defaults. */
export function parseThresholds(raw: string | undefined | null): number[] {
  if (!raw) return [...DEFAULT_THRESHOLDS]
  const values = raw
    .split(",")
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean)
    .map((v) => (v === "expired" ? 0 : Number(v)))
  if (!values.length || values.some((v) => !Number.isInteger(v) || v < 0 || v > 365)) {
    return [...DEFAULT_THRESHOLDS]
  }
  return [...new Set(values)].sort((a, b) => b - a)
}

export interface MonitorConfig {
  /** Max domains claimed per batch. */
  batchSize: number
  /** Parallel TLS checks within a batch. */
  concurrency: number
  /** Stop claiming new work after this long (keeps runs inside function limits). */
  timeBudgetMs: number
  checkTimeoutMs: number
  /** How long a domain/notification lease lasts before another run may reclaim it. */
  leaseMs: number
  defaultIntervalMinutes: number
  /** After a failed check, retry sooner than the normal interval. */
  errorRetryMinutes: number
  thresholds: number[]
  notifyMaxAttempts: number
  notifyRetryBaseMinutes: number
  notifyBatchSize: number
  historyRetentionDays: number
}

export function getMonitorConfig(): MonitorConfig {
  return {
    batchSize: int("MONITOR_BATCH_SIZE", 25, { min: 1, max: 500 }),
    concurrency: int("MONITOR_CONCURRENCY", 5, { min: 1, max: 50 }),
    timeBudgetMs: int("MONITOR_TIME_BUDGET_MS", 45_000, { min: 1_000 }),
    checkTimeoutMs: int("MONITOR_CHECK_TIMEOUT_MS", 10_000, { min: 1_000, max: 60_000 }),
    leaseMs: int("MONITOR_LEASE_MS", 5 * 60_000, { min: 30_000 }),
    defaultIntervalMinutes: int("MONITOR_DEFAULT_INTERVAL_MINUTES", 1440, { min: 5 }),
    errorRetryMinutes: int("MONITOR_ERROR_RETRY_MINUTES", 60, { min: 1 }),
    thresholds: parseThresholds(process.env.NOTIFY_THRESHOLDS),
    notifyMaxAttempts: int("NOTIFY_MAX_ATTEMPTS", 5, { min: 1, max: 20 }),
    notifyRetryBaseMinutes: int("NOTIFY_RETRY_BASE_MINUTES", 15, { min: 1 }),
    notifyBatchSize: int("NOTIFY_BATCH_SIZE", 50, { min: 1, max: 500 }),
    historyRetentionDays: int("MONITOR_HISTORY_RETENTION_DAYS", 90, { min: 1 }),
  }
}
