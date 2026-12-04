/**
 * Structured JSON logger for the monitoring engine. One line per event so log
 * drains (Vercel, Docker, journald) can filter on `event` and `runId`.
 * Any field whose name looks sensitive is redacted before it is written.
 */

type Level = "debug" | "info" | "warn" | "error"
export type LogFields = Record<string, unknown>

const SENSITIVE = /pass(word)?|secret|token|authorization|api[-_]?key|private[-_]?key|cookie|credential/i

export function redact(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || typeof value !== "object") {
    if (typeof value === "string") return redactString(value)
    return value
  }
  if (value instanceof Error) return { name: value.name, message: redactString(value.message) }
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1))
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(value)) {
    out[k] = SENSITIVE.test(k) ? "[REDACTED]" : redact(v, depth + 1)
  }
  return out
}

function redactString(s: string): string {
  return s
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, "[REDACTED PRIVATE KEY]")
    .replace(/(postgres(?:ql)?:\/\/[^:\s/]+:)[^@\s]+@/gi, "$1[REDACTED]@")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/g, "$1[REDACTED]")
}

let sink: ((line: string, level: Level) => void) | null = null

/** Tests can capture log lines. */
export function setLogSink(fn: ((line: string, level: Level) => void) | null) {
  sink = fn
}

function write(level: Level, event: string, fields: LogFields) {
  if (level === "debug" && process.env.MONITOR_LOG_LEVEL !== "debug") return
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    event,
    ...(redact(fields) as LogFields),
  })
  if (sink) return sink(line, level)
  if (process.env.MONITOR_LOG_SILENT === "true") return
  if (level === "error") console.error(line)
  else if (level === "warn") console.warn(line)
  else console.log(line)
}

export interface Logger {
  debug(event: string, fields?: LogFields): void
  info(event: string, fields?: LogFields): void
  warn(event: string, fields?: LogFields): void
  error(event: string, fields?: LogFields): void
  child(fields: LogFields): Logger
}

export function createLogger(base: LogFields = {}): Logger {
  return {
    debug: (e, f = {}) => write("debug", e, { ...base, ...f }),
    info: (e, f = {}) => write("info", e, { ...base, ...f }),
    warn: (e, f = {}) => write("warn", e, { ...base, ...f }),
    error: (e, f = {}) => write("error", e, { ...base, ...f }),
    child: (f) => createLogger({ ...base, ...f }),
  }
}

export const logger = createLogger({ service: "ssl-monitor" })
