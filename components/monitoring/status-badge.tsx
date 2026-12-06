import { cn } from "@/lib/utils"

type Tone = "good" | "warn" | "bad" | "neutral" | "info"

const TONES: Record<Tone, string> = {
  good: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 ring-emerald-500/20",
  warn: "bg-amber-500/10 text-amber-700 dark:text-amber-400 ring-amber-500/20",
  bad: "bg-red-500/10 text-red-700 dark:text-red-400 ring-red-500/20",
  info: "bg-sky-500/10 text-sky-700 dark:text-sky-400 ring-sky-500/20",
  neutral: "bg-muted text-muted-foreground ring-border",
}

const DOTS: Record<Tone, string> = {
  good: "bg-emerald-500",
  warn: "bg-amber-500",
  bad: "bg-red-500",
  info: "bg-sky-500",
  neutral: "bg-muted-foreground/60",
}

/** Maps every status string used in the monitoring tables to a tone and label. */
const STATUS: Record<string, { tone: Tone; label: string }> = {
  // domains
  valid: { tone: "good", label: "Valid" },
  expiring: { tone: "warn", label: "Expiring" },
  expired: { tone: "bad", label: "Expired" },
  invalid: { tone: "bad", label: "Invalid" },
  error: { tone: "bad", label: "Check failed" },
  pending: { tone: "neutral", label: "Pending" },
  paused: { tone: "neutral", label: "Paused" },
  disabled: { tone: "neutral", label: "Disabled" },
  // runs, checks, notifications
  completed: { tone: "good", label: "Completed" },
  running: { tone: "info", label: "Running" },
  failed: { tone: "bad", label: "Failed" },
  success: { tone: "good", label: "Success" },
  sent: { tone: "good", label: "Sent" },
  sending: { tone: "info", label: "Sending" },
  // severities
  info: { tone: "info", label: "Notice" },
  warning: { tone: "warn", label: "Warning" },
  critical: { tone: "bad", label: "Critical" },
}

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const s = STATUS[status] ?? { tone: "neutral" as Tone, label: status }
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset",
        TONES[s.tone],
        className,
      )}
    >
      <span className={cn("size-1.5 rounded-full", DOTS[s.tone])} aria-hidden="true" />
      {s.label}
    </span>
  )
}
