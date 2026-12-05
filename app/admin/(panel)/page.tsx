import Link from "next/link"
import { AlertTriangle, CalendarClock, Globe, ShieldCheck } from "lucide-react"
import { AddDomainForm, CheckNowButton, RunAllButton, TestEmailForm } from "@/components/admin/controls"
import { StatusBadge } from "@/components/admin/status-badge"
import { DaysLeft, EmptyState, PageHeader, Panel, StatTile } from "@/components/admin/ui"
import { formatDate, formatDateTime, relativeTime } from "@/lib/admin/format"
import { requireAdmin } from "@/lib/admin/guard"
import { recentRuns } from "@/lib/admin/queries"
import { getDb, isDatabaseConfigured } from "@/lib/db/client"
import { isSmtpConfigured } from "@/lib/email/mailer"
import { getHealth } from "@/lib/monitoring/health"
import { type DomainWithRecipients, listDomains } from "@/lib/monitoring/registry"

export const metadata = { title: "Overview" }

const ATTENTION = new Set(["expiring", "expired", "invalid", "error"])

/** Problems first, then soonest expiry. */
function byUrgency(a: DomainWithRecipients, b: DomainWithRecipients) {
  const rank = (d: DomainWithRecipients) =>
    !d.enabled ? 4 : d.status === "error" || d.status === "expired" || d.status === "invalid" ? 0 : d.status === "expiring" ? 1 : d.status === "pending" ? 2 : 3
  return rank(a) - rank(b) || (a.daysRemaining ?? 1e9) - (b.daysRemaining ?? 1e9) || a.hostname.localeCompare(b.hostname)
}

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

const hostOf = (d: DomainWithRecipients) => (d.port === 443 ? d.hostname : `${d.hostname}:${d.port}`)

export default async function OverviewPage() {
  await requireAdmin()

  if (!isDatabaseConfigured()) {
    return (
      <>
        <PageHeader title="Overview" />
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
        title="Overview"
        description={
          scheduler.lastRunAt ? (
            <>Last monitoring run {relativeTime(scheduler.lastRunAt)}. Daily checks run at 06:00 UTC.</>
          ) : (
            "No monitoring run yet. Daily checks run at 06:00 UTC."
          )
        }
        actions={<RunAllButton />}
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
        <AddDomainForm />
      </Panel>

      <Panel
        title="Domains"
        description={`${domains.length} monitored · sorted by urgency`}
        className="mt-6"
        flush
      >
        {domains.length === 0 ? (
          <EmptyState title="No domains yet">Add one above to start monitoring its certificate.</EmptyState>
        ) : (
          <>
            {/* Table on md+ */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <caption className="sr-only">Monitored domains</caption>
                <thead>
                  <tr className="border-b border-border text-left text-xs uppercase tracking-wider text-muted-foreground">
                    <th scope="col" className="px-5 py-3 font-medium">Domain</th>
                    <th scope="col" className="px-5 py-3 font-medium">Status</th>
                    <th scope="col" className="px-5 py-3 text-right font-medium">Expires in</th>
                    <th scope="col" className="px-5 py-3 font-medium">Last checked</th>
                    <th scope="col" className="px-5 py-3 font-medium">Alerts</th>
                    <th scope="col" className="px-5 py-3"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {domains.map((d) => (
                    <tr key={d.id} className="transition-colors hover:bg-muted/40">
                      <td className="max-w-[260px] px-5 py-4">
                        <Link href={`/admin/domains/${d.id}`} className="block truncate font-mono text-[13px] font-medium text-foreground hover:text-accent hover:underline">
                          {hostOf(d)}
                        </Link>
                        <div className="truncate text-xs text-muted-foreground">{d.label || d.issuer || " "}</div>
                      </td>
                      <td className="px-5 py-4">
                        <StatusBadge status={d.enabled ? d.status : "paused"} />
                      </td>
                      <td className="whitespace-nowrap px-5 py-4 text-right">
                        <DaysLeft days={d.daysRemaining} status={d.status} />
                        <div className="text-xs text-muted-foreground">{formatDate(d.validTo)}</div>
                      </td>
                      <td className="whitespace-nowrap px-5 py-4 text-muted-foreground" title={formatDateTime(d.lastCheckedAt)}>
                        {relativeTime(d.lastCheckedAt)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-4 text-muted-foreground">
                        {!d.notifyEnabled ? "Off" : d.recipients.length ? `${d.recipients.length} recipient${d.recipients.length === 1 ? "" : "s"}` : <span className="text-amber-600 dark:text-amber-400">No recipients</span>}
                      </td>
                      <td className="px-5 py-4 text-right">
                        <CheckNowButton id={d.id} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Cards below md */}
            <ul className="divide-y divide-border md:hidden">
              {domains.map((d) => (
                <li key={d.id} className="space-y-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <Link href={`/admin/domains/${d.id}`} className="min-w-0 truncate font-mono text-sm font-medium text-foreground hover:underline">
                      {hostOf(d)}
                    </Link>
                    <StatusBadge status={d.enabled ? d.status : "paused"} />
                  </div>
                  <dl className="grid grid-cols-2 gap-2 text-sm">
                    <dt className="text-muted-foreground">Expires in</dt>
                    <dd className="text-right"><DaysLeft days={d.daysRemaining} status={d.status} /></dd>
                    <dt className="text-muted-foreground">Last checked</dt>
                    <dd className="text-right text-muted-foreground">{relativeTime(d.lastCheckedAt)}</dd>
                    <dt className="text-muted-foreground">Alerts</dt>
                    <dd className="text-right text-muted-foreground">{!d.notifyEnabled ? "Off" : `${d.recipients.length} recipient${d.recipients.length === 1 ? "" : "s"}`}</dd>
                  </dl>
                  <CheckNowButton id={d.id} />
                </li>
              ))}
            </ul>
          </>
        )}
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
            <TestEmailForm />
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
