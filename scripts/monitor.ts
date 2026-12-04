/**
 * Monitoring CLI — for self-hosted cron, manual runs and setup checks.
 *
 *   npm run monitor -- run                       run one monitoring pass now
 *   npm run monitor -- add example.com --email ops@example.com [--email ...] [--port 443] [--thresholds 30,7,1,0]
 *   npm run monitor -- list
 *   npm run monitor -- check-now <domain-id>     make a domain due, then `run`
 *   npm run monitor -- remove <domain-id>
 *   npm run monitor -- test-email you@example.com
 *   npm run monitor -- health
 */
import "./load-env"
import { createDb } from "@/lib/db/client"
import { getSmtpConfig, createSmtpMailer, mailerFromEnv, isSmtpConfigured } from "@/lib/email/mailer"
import { renderTestEmail } from "@/lib/email/templates"
import { getHealth } from "@/lib/monitoring/health"
import { addDomain, listDomains, markDue, removeDomain } from "@/lib/monitoring/registry"
import { runMonitoring } from "@/lib/monitoring/run"

function flags(args: string[], name: string): string[] {
  const out: string[] = []
  args.forEach((a, i) => {
    if (a === `--${name}` && args[i + 1]) out.push(args[i + 1])
  })
  return out
}

function requireDb() {
  const url = process.env.DATABASE_URL
  if (!url) throw new Error("DATABASE_URL is not set")
  return createDb(url, { max: 5 })
}

async function main() {
  const [command, ...args] = process.argv.slice(2)

  switch (command) {
    case "run": {
      const { db, close } = requireDb()
      const mailer = mailerFromEnv()
      try {
        const summary = await runMonitoring({ db, trigger: "cli", mailer })
        console.log(JSON.stringify(summary, null, 2))
        process.exitCode = summary.status === "completed" ? 0 : 1
      } finally {
        mailer?.close()
        await close()
      }
      return
    }
    case "add": {
      const hostname = args[0]
      if (!hostname || hostname.startsWith("--")) throw new Error("Usage: add <hostname> --email <address> ...")
      const thresholds = flags(args, "thresholds")[0]
      const { db, close } = requireDb()
      try {
        const d = await addDomain(db, {
          hostname,
          port: flags(args, "port")[0] ? Number(flags(args, "port")[0]) : undefined,
          recipients: flags(args, "email"),
          notifyThresholds: thresholds ? thresholds.split(",").map((t) => (t.trim() === "expired" ? 0 : Number(t))) : null,
          label: flags(args, "label")[0],
        })
        console.log(`Added ${d.hostname}:${d.port} (id ${d.id}) with ${d.recipients.length} recipient(s)`)
      } finally {
        await close()
      }
      return
    }
    case "list": {
      const { db, close } = requireDb()
      try {
        const domains = await listDomains(db)
        console.table(
          domains.map((d) => ({
            id: d.id,
            host: d.port === 443 ? d.hostname : `${d.hostname}:${d.port}`,
            status: d.status,
            days: d.daysRemaining,
            expires: d.validTo?.toISOString().slice(0, 10) ?? "",
            next: d.nextCheckAt.toISOString().slice(0, 16),
            error: d.lastErrorCode ?? "",
            recipients: d.recipients.length,
          })),
        )
      } finally {
        await close()
      }
      return
    }
    case "check-now":
    case "remove": {
      const id = args[0]
      if (!id) throw new Error(`Usage: ${command} <domain-id>`)
      const { db, close } = requireDb()
      try {
        const ok = command === "remove" ? await removeDomain(db, id) : await markDue(db, id)
        console.log(ok ? `${command === "remove" ? "Removed" : "Marked due"}: ${id}` : `Not found: ${id}`)
        process.exitCode = ok ? 0 : 1
      } finally {
        await close()
      }
      return
    }
    case "test-email": {
      const to = args[0]
      if (!to) throw new Error("Usage: test-email <address>")
      const mailer = createSmtpMailer(getSmtpConfig())
      try {
        const result = await mailer.send({ to, ...renderTestEmail() })
        if (result.ok) {
          console.log(`Accepted by SMTP server. messageId=${result.messageId} response="${result.response}"`)
        } else {
          console.error(`NOT accepted: ${result.error}${result.response ? ` (${result.response})` : ""}`)
          process.exitCode = 1
        }
      } finally {
        mailer.close()
      }
      return
    }
    case "health": {
      const conn = process.env.DATABASE_URL ? requireDb() : null
      const mailer = mailerFromEnv()
      try {
        const report = await getHealth({
          db: conn?.db ?? null,
          smtpConfigured: isSmtpConfigured(),
          cronSecretConfigured: Boolean(process.env.CRON_SECRET && process.env.CRON_SECRET.length >= 16),
          verifyMailer: mailer,
          detailed: true,
        })
        console.log(JSON.stringify(report, null, 2))
        process.exitCode = report.status === "unavailable" ? 1 : 0
      } finally {
        mailer?.close()
        await conn?.close()
      }
      return
    }
    default:
      console.log(
        "Commands: run | add <host> --email <addr> [--port N] [--thresholds 30,7,1,0] | list | check-now <id> | remove <id> | test-email <addr> | health",
      )
      process.exitCode = command ? 1 : 0
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
