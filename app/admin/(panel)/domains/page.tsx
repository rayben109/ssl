import Link from "next/link"
import { AlertTriangle, CalendarClock, Globe, ShieldCheck } from "lucide-react"
import { AddDomainForm, RunAllButton, TestEmailForm } from "@/components/monitoring/controls"
import { StatusBadge } from "@/components/monitoring/status-badge"
import { DaysLeft, EmptyState, PageHeader, Panel, StatTile } from "@/components/monitoring/ui"
import { formatDate, formatDateTime, relativeTime } from "@/lib/admin/format"
import { requireAdmin } from "@/lib/admin/guard"
import { domainOwners, recentRuns } from "@/lib/admin/queries"
import { DomainList, byUrgency } from "@/components/monitoring/domain-list"
import { getDb, isDatabaseConfigured } from "@/lib/db/client"
import { isSmtpConfigured } from "@/lib/email/mailer"
import { getHealth } from "@/lib/monitoring/health"
import { addDomainAction, checkNowAction, runAllAction, sendTestEmailAction } from "@/app/admin/actions"
import { type DomainWithRecipients, listDomains } from "@/lib/monitoring/registry"

export const metadata = { title: "Domains" }

const ATTENTION = new Set(["expiring", "expired", "invalid", "error"])

function StatusLine({ label, tone, text }: { label: string; tone: "good" | "warn" | "bad"; text: string }) {
  const dot = { good: "bg-emerald-500", warn: "bg-amber-500", bad: "bg-red-500" }[tone]
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="flex items-center gap-2 text-right text-foreground">
        <span className={`size-2 shrink-0 rounded-full ${dot}`} aria-hidden="true" />
        {text}
      </dd>
    </div>
  )
}

export default async function AdminDomainsPage() {
  await requireAdmin()

  if (!isDatabaseConfigured()) {
    return (
      <>
        <PageHeader title="Domains" />
        <Panel>
          <EmptyState title="No database configured">Set DATABASE_URL and run the migration to start monitoring.</EmptyState>
        </Panel>
      </>
    )
  }

  const db = getDb()
  const [domains, runs, health] = await Promise.all([
    listDomains(db),
    recentRuns(db, 5),
    getHealth({
      db,
      smtpConfigured: isSmtpConfigured(),
      cronSecretConfigured: Boolean(process.env.CRON_SECRET && process.env.CRON_SECRET.length >= 16),
    }),
  ])
  domains.sort(byUrgency)
  const owners = await domainOwners(db, domains)

  const active = domains.filter((d) => d.enabled)
  const healthy = active.filter((d) => d.status === "valid").length
  const attention = active.filter((d) => ATTENTION.has(d.status))
  const nextExpiry = active
    .filter((d) => d.validTo && d.status !== "error")
    .sort((a, b) => a.validTo!.getTime() - b.validTo!.getTime())[0]
  const { database, smtp, scheduler } = health.components

  return (
    <>
      <PageHeader
        title="Domains"
        description={
          scheduler.lastRunAt ? (
            <>Last monitoring run {relativeTime(scheduler.lastRunAt)}. Daily checks run at 06:00 UTC.</>
          ) : (
            "No monitoring run yet. Daily checks run at 06:00 UTC."
          )
        }
        actions={<RunAllButton action={runAllAction} />}
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile
          label="Domains monitored"
          value={active.length}
          hint={domains.length > active.length ? `${domains.length - active.length} paused` : "All active"}
          icon={Globe}
        />
        <StatTile label="Healthy" value={healthy} hint="Valid and not expiring soon" icon={ShieldCheck} tone={healthy ? "good" : "default"} />
        <StatTile
          label="Need attention"
          value={attention.length}
          hint={attention.length ? attention.map((d) => d.hostname).slice(0, 2).join(", ") : "Nothing to do"}
          icon={AlertTriangle}
          tone={attention.length ? "warn" : "default"}
        />
        <StatTile
          label="Next expiry"
          value={nextExpiry ? <DaysLeft days={nextExpiry.daysRemaining} status={nextExpiry.status} /> : "—"}
          hint={nextExpiry ? `${nextExpiry.hostname} · ${formatDate(nextExpiry.validTo)}` : "No certificates yet"}
          icon={CalendarClock}
        />
      </div>

      <Panel title="Add a domain" className="mt-6">
        <AddDomainForm action={addDomainAction} />
      </Panel>

      <Panel
        title="Domains"
        description={`${domains.length} monitored · sorted by urgency`}
        className="mt-6"
        flush
      >
        <DomainList domains={domains} basePath="/admin/domains" checkAction={checkNowAction} owners={owners} empty="Add one above to start monitoring its certificate." />
      </Panel>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Panel title="System status">
          <dl className="space-y-3 text-sm">
            <StatusLine
              label="Database"
              tone={database.reachable && database.schemaReady ? "good" : "bad"}
              text={database.reachable ? (database.schemaReady ? "Connected" : "Tables missing — run the migration") : "Unreachable"}
            />
            <StatusLine
              label="Email (SMTP)"
              tone={smtp.configured ? "good" : "bad"}
              text={smtp.configured ? "Configured" : "Not configured — alerts will queue"}
            />
            <StatusLine
              label="Scheduler"
              tone={!scheduler.cronSecretConfigured || scheduler.stale ? "warn" : "good"}
              text={
                !scheduler.cronSecretConfigured
                  ? "CRON_SECRET missing"
                  : scheduler.stale
                    ? "No run in the last 26 hours"
                    : `Last run ${relativeTime(scheduler.lastRunAt)}`
              }
            />
          </dl>
          <div className="mt-5 border-t border-border pt-5">
            <p className="mb-3 text-xs text-muted-foreground">Send the branded test message to confirm alerts reach an inbox.</p>
            <TestEmailForm action={sendTestEmailAction} />
          </div>
        </Panel>

        <Panel title="Recent runs" actions={<Link href="/admin/activity" className="text-xs font-medium text-accent hover:underline">View all activity</Link>} flush>
          {runs.length === 0 ? (
            <EmptyState title="No runs yet" />
          ) : (
            <ul className="divide-y divide-border text-sm">
              {runs.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 px-5 py-3">
                  <div className="min-w-0">
                    <div className="text-foreground">
                      {r.domainsChecked} checked{r.domainsFailed ? `, ${r.domainsFailed} failed` : ""}
                      {r.notificationsSent ? ` · ${r.notificationsSent} sent` : ""}
                    </div>
                    <div className="text-xs text-muted-foreground" title={formatDateTime(r.startedAt)}>
                      {relativeTime(r.startedAt)} · {r.trigger}
                    </div>
                  </div>
                  <StatusBadge status={r.status} />
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  )
}
