import Link from "next/link"
import { StatusBadge } from "@/components/monitoring/status-badge"
import { EmptyState, PageHeader, Panel } from "@/components/monitoring/ui"
import { formatDateTime, relativeTime } from "@/lib/admin/format"
import { requireAdmin } from "@/lib/admin/guard"
import { recentNotifications, recentRuns } from "@/lib/admin/queries"
import { getDb, isDatabaseConfigured } from "@/lib/db/client"

export const metadata = { title: "Activity" }

const TRIGGERS: Record<string, string> = { cron: "Daily schedule", manual: "Dashboard", cli: "Command line", test: "Test" }

function seconds(start: Date, end: Date | null) {
  return end ? `${((end.getTime() - start.getTime()) / 1000).toFixed(1)} s` : "—"
}

export default async function ActivityPage() {
  await requireAdmin()
  if (!isDatabaseConfigured()) {
    return (
      <>
        <PageHeader title="Activity" />
        <Panel>
          <EmptyState title="No database configured" />
        </Panel>
      </>
    )
  }
  const db = getDb()
  const [runs, alerts] = await Promise.all([recentRuns(db, 30), recentNotifications(db, 50)])

  return (
    <>
      <PageHeader title="Activity" description="Monitoring runs and alert emails, newest first. Times are UTC." />

      <Panel title="Alert emails" description={`Latest ${alerts.length}`} flush>
        {alerts.length === 0 ? (
          <EmptyState title="No alerts sent yet">Alerts go out as certificates reach their alert stages.</EmptyState>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Alert emails</caption>
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <th scope="col" className="px-5 py-3 font-medium">Domain</th>
                  <th scope="col" className="px-5 py-3 font-medium">Stage</th>
                  <th scope="col" className="px-5 py-3 font-medium">Recipient</th>
                  <th scope="col" className="px-5 py-3 font-medium">Status</th>
                  <th scope="col" className="px-5 py-3 text-right font-medium">Attempts</th>
                  <th scope="col" className="px-5 py-3 font-medium">When</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {alerts.map((n) => (
                  <tr key={n.id}>
                    <td className="px-5 py-3">
                      <Link href={`/admin/domains/${n.domainId}`} className="font-mono text-[13px] text-foreground hover:text-accent hover:underline">
                        {n.hostname}
                      </Link>
                    </td>
                    <td className="whitespace-nowrap px-5 py-3"><StatusBadge status={n.severity} /></td>
                    <td className="px-5 py-3 text-foreground">{n.recipient}</td>
                    <td className="px-5 py-3">
                      <StatusBadge status={n.status} />
                      {n.lastError && n.status !== "sent" && <div className="mt-1 max-w-xs truncate text-xs text-muted-foreground" title={n.lastError}>{n.lastError}</div>}
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums text-muted-foreground">{n.attempts}</td>
                    <td className="whitespace-nowrap px-5 py-3 text-muted-foreground" title={formatDateTime(n.sentAt ?? n.createdAt)}>
                      {relativeTime(n.sentAt ?? n.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <Panel title="Monitoring runs" description={`Latest ${runs.length}`} className="mt-6" flush>
        {runs.length === 0 ? (
          <EmptyState title="No runs yet" />
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Monitoring runs</caption>
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <th scope="col" className="px-5 py-3 font-medium">Started</th>
                  <th scope="col" className="px-5 py-3 font-medium">Triggered by</th>
                  <th scope="col" className="px-5 py-3 font-medium">Status</th>
                  <th scope="col" className="px-5 py-3 text-right font-medium">Checked</th>
                  <th scope="col" className="px-5 py-3 text-right font-medium">Failed</th>
                  <th scope="col" className="px-5 py-3 text-right font-medium">Alerts sent</th>
                  <th scope="col" className="px-5 py-3 text-right font-medium">Duration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {runs.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap px-5 py-3 text-foreground">{formatDateTime(r.startedAt)}</td>
                    <td className="px-5 py-3 text-muted-foreground">{TRIGGERS[r.trigger] ?? r.trigger}</td>
                    <td className="px-5 py-3">
                      <StatusBadge status={r.status} />
                      {r.error && <div className="mt-1 max-w-xs truncate text-xs text-muted-foreground" title={r.error}>{r.error}</div>}
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums text-foreground">{r.domainsChecked}</td>
                    <td className={`px-5 py-3 text-right tabular-nums ${r.domainsFailed ? "text-red-600 dark:text-red-400" : "text-muted-foreground"}`}>{r.domainsFailed}</td>
                    <td className="px-5 py-3 text-right tabular-nums text-muted-foreground">
                      {r.notificationsSent}
                      {r.notificationsFailed ? <span className="text-red-600 dark:text-red-400"> ({r.notificationsFailed} failed)</span> : null}
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums text-muted-foreground">{seconds(r.startedAt, r.finishedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </>
  )
}
