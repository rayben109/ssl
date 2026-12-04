import { NextResponse } from "next/server"
import { requireBearer } from "@/lib/auth/bearer"
import { getDb, isDatabaseConfigured } from "@/lib/db/client"
import { mailerFromEnv } from "@/lib/email/mailer"
import { runMonitoring } from "@/lib/monitoring/run"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
// Vercel Hobby allows up to 60s. The run stops claiming work well before this
// (MONITOR_TIME_BUDGET_MS, default 45s) and leaves the rest for the next run.
export const maxDuration = 60

/**
 * Scheduled monitoring run.
 * - Vercel Cron calls this with GET and `Authorization: Bearer $CRON_SECRET`.
 * - Trigger manually with POST and the same header (see README).
 */
async function handle(request: Request, trigger: "cron" | "manual") {
  const auth = requireBearer(request, "CRON_SECRET")
  if (!auth.ok) return auth.response

  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "DATABASE_URL is not configured" }, { status: 503 })
  }

  const mailer = mailerFromEnv()
  try {
    const summary = await runMonitoring({ db: getDb(), trigger, mailer })
    return NextResponse.json(summary, { status: summary.status === "completed" ? 200 : 500 })
  } finally {
    mailer?.close()
  }
}

export async function GET(request: Request) {
  return handle(request, "cron")
}

export async function POST(request: Request) {
  return handle(request, "manual")
}
