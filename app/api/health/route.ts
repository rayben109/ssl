import { NextResponse } from "next/server"
import { requireBearer } from "@/lib/auth/bearer"
import { getDb, isDatabaseConfigured } from "@/lib/db/client"
import { isSmtpConfigured, mailerFromEnv } from "@/lib/email/mailer"
import { getHealth } from "@/lib/monitoring/health"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * Readiness of the monitoring infrastructure.
 * - Public: overall status + component booleans (no counts, no error details).
 * - `?detailed=1` with `Authorization: Bearer $MONITOR_ADMIN_TOKEN`: adds the
 *   last run, domain/notification counts and a live SMTP verification.
 *
 * Returns 200 when ok/degraded and 503 when unavailable, so it can back an
 * uptime monitor directly.
 */
export async function GET(request: Request) {
  const wantsDetail = new URL(request.url).searchParams.get("detailed") === "1"
  let detailed = false
  if (wantsDetail) {
    const auth = requireBearer(request, "MONITOR_ADMIN_TOKEN")
    if (!auth.ok) return auth.response
    detailed = true
  }

  const mailer = detailed ? mailerFromEnv() : null
  try {
    const report = await getHealth({
      db: isDatabaseConfigured() ? getDb() : null,
      smtpConfigured: isSmtpConfigured(),
      cronSecretConfigured: Boolean(process.env.CRON_SECRET && process.env.CRON_SECRET.length >= 16),
      verifyMailer: mailer,
      detailed,
    })
    return NextResponse.json(report, { status: report.status === "unavailable" ? 503 : 200 })
  } finally {
    mailer?.close()
  }
}
