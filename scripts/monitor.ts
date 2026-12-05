/**
 * Monitoring CLI — for self-hosted cron, manual runs and setup checks.
 *
 *   npm run monitor -- run                       run one monitoring pass now
 *   npm run monitor -- add example.com --email ops@example.com [--email ...] [--port 443] [--thresholds 30,7,1,0]
 *   npm run monitor -- list
 *   npm run monitor -- recipients <domain-id> --email a@example.com [--email ...]   replace alert recipients
 *   npm run monitor -- check-now <domain-id>     make a domain due, then `run`
 *   npm run monitor -- remove <domain-id>
 *   npm run monitor -- test-email you@example.com
 *   npm run monitor -- health
 *
 * Unknown options are an error (a typo must not silently drop recipients).
 */
import { parseArgs } from "node:util"
import "./load-env"
import { createDb } from "@/lib/db/client"
import { getSmtpConfig, createSmtpMailer, mailerFromEnv, isSmtpConfigured } from "@/lib/email/mailer"
import { renderTestEmail } from "@/lib/email/templates"
import { getHealth } from "@/lib/monitoring/health"
import { addDomain, listDomains, markDue, removeDomain, updateDomain } from "@/lib/monitoring/registry"
import { runMonitoring } from "@/lib/monitoring/run"

const USAGE = `Commands:
  run
  add <host> --email <addr> [--email ...] [--port N] [--thresholds 30,7,1,0] [--label text]
  list
  recipients <domain-id> --email <addr> [--email ...]
  check-now <domain-id>
  remove <domain-id>
  test-email <addr>
  health`

type OptionSpec = Record<string, { type: "string"; multiple?: boolean }>

/** Strict parsing: unknown options, missing values and extra arguments all fail. */
function parse<T extends OptionSpec>(args: string[], options: T, positionals: string[]) {
  let parsed
  try {
    parsed = parseArgs({ args, options, allowPositionals: true, strict: true })
  } catch (err) {
    // Node's unknown-option message adds a confusing hint about positionals; keep the first sentence.
    const message = (err as Error).message.split(". To specify")[0]
    throw new Error(`${message}

${USAGE}`)
  }
  if (parsed.positionals.length !== positionals.length) {
    throw new Error(`Expected ${positionals.map((p) => `<${p}>`).join(" ") || "no arguments"}

${USAGE}`)
  }
  return { values: parsed.values, positionals: parsed.positionals }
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
      parse(args, {}, [])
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
      const { values, positionals } = parse(
        args,
        {
          email: { type: "string", multiple: true },
          port: { type: "string" },
          thresholds: { type: "string" },
          label: { type: "string" },
        },
        ["hostname"],
      )
      const { db, close } = requireDb()
      try {
        const d = await addDomain(db, {
          hostname: positionals[0],
          port: values.port ? Number(values.port) : undefined,
          recipients: values.email ?? [],
          notifyThresholds: values.thresholds
            ? values.thresholds.split(",").map((t) => (t.trim() === "expired" ? 0 : Number(t)))
            : null,
          label: values.label,
        })
        console.log(`Added ${d.hostname}:${d.port} (id ${d.id}) with ${d.recipients.length} recipient(s)`)
        if (!d.recipients.length) console.log("Warning: no recipients, so no alerts will be sent. Add some with `recipients`.")
      } finally {
        await close()
      }
      return
    }
    case "list": {
      parse(args, {}, [])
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
    case "recipients": {
      const { values, positionals } = parse(args, { email: { type: "string", multiple: true } }, ["domain-id"])
      if (!values.email?.length) throw new Error(`Give at least one --email

${USAGE}`)
      const { db, close } = requireDb()
      try {
        const d = await updateDomain(db, positionals[0], { recipients: values.email })
        console.log(d ? `${d.hostname}: ${d.recipients.length} recipient(s)` : `Not found: ${positionals[0]}`)
        process.exitCode = d ? 0 : 1
      } finally {
        await close()
      }
      return
    }
    case "check-now":
    case "remove": {
      const [id] = parse(args, {}, ["domain-id"]).positionals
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
      const [to] = parse(args, {}, ["address"]).positionals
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
      parse(args, {}, [])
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
      if (command) console.error(`Unknown command: ${command}
`)
      console.log(USAGE)
      process.exitCode = command ? 1 : 0
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
