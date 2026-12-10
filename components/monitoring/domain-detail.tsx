import { StatusBadge } from "@/components/monitoring/status-badge"
import { DaysLeft, EmptyState, Panel } from "@/components/monitoring/ui"
import { formatDateTime, relativeTime } from "@/lib/admin/format"
import type { domainChecks, domainNotifications } from "@/lib/admin/queries"
import type { DomainWithRecipients } from "@/lib/monitoring/registry"

/*
 * The body of a domain page, shared by the admin and customer dashboards.
 * The caller loads the data (after its own permission check) and supplies the
 * settings form with its own server action.
 */

function Fact({ label, children, mono }: { label: string; children: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className={`min-w-0 break-words text-right text-foreground ${mono ? "font-mono text-xs leading-5" : ""}`}>{children}</dd>
    </div>
  )
}

const yesNo = (v: boolean | null, yes: string, no: string) => (v === null ? "—" : v ? yes : no)

export function DomainDetail({
  domain,
  checks,
  alerts,
  settings,
}: {
  domain: DomainWithRecipients
  checks: Awaited<ReturnType<typeof domainChecks>>
  alerts: Awaited<ReturnType<typeof domainNotifications>>
  settings: React.ReactNode
}) {
  const host = domain.port === 443 ? domain.hostname : `${domain.hostname}:${domain.port}`
  // The latest check flags servers that disagree (see SERVER_MISMATCH in lib/monitoring/run.ts).
  const latest = checks[0]
  const serverWarning = latest?.outcome === "success" && latest.errorCode === "SERVER_MISMATCH" ? latest.error : null
  return (
    <>
      {serverWarning && (
        <div role="alert" className="mb-6 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm">
          <p className="font-medium text-amber-700 dark:text-amber-400">This domain points to more than one server</p>
          <p className="mt-1 text-muted-foreground">
            {serverWarning}. Visitors can land on any of them, so the soonest expiry is the one shown and alerted on. Remove
            the old DNS record, or renew the certificate on every server.
          </p>
        </div>
      )}
      {domain.lastError && domain.status === "error" && (
        <div role="alert" className="mb-6 rounded-xl border border-red-500/30 bg-red-500/5 p-4 text-sm">
          <p className="font-medium text-red-700 dark:text-red-400">The last check failed ({domain.lastErrorCode})</p>
          <p className="mt-1 text-muted-foreground">
            {domain.lastError}. {domain.consecutiveFailures} failure{domain.consecutiveFailures === 1 ? "" : "s"} in a row since{" "}
            {formatDateTime(domain.lastErrorAt)}. A failed check never counts as an expired certificate.
          </p>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-5">
        <Panel title="Certificate" className="lg:col-span-2">
          {domain.validTo ? (
            <dl className="divide-y divide-border">
              <Fact label="Expires in"><DaysLeft days={domain.daysRemaining} status={domain.status} /></Fact>
              <Fact label="Valid until">{formatDateTime(domain.validTo)}</Fact>
              <Fact label="Valid from">{formatDateTime(domain.validFrom)}</Fact>
              <Fact label="Issuer">{domain.issuer ?? "—"}</Fact>
              <Fact label="Name match">{yesNo(domain.hostnameMatch, "Matches", "Does not match")}</Fact>
              <Fact label="Chain">{yesNo(domain.chainTrusted, "Trusted", "Not trusted")}</Fact>
              <Fact label="TLS">{domain.tlsVersion ?? "—"}</Fact>
              <Fact label="IP address" mono>{domain.ipAddress ?? "—"}</Fact>
              <Fact label="SHA-256" mono>{domain.fingerprintSha256 ?? "—"}</Fact>
            </dl>
          ) : (
            <EmptyState title="No certificate data yet">Run a check to read the certificate.</EmptyState>
          )}
        </Panel>

        <Panel title="Settings" className="lg:col-span-3">
          {settings}
          <p className="mt-4 text-xs text-muted-foreground">Next scheduled check {relativeTime(domain.nextCheckAt)}.</p>
        </Panel>
      </div>

      <Panel title="Alerts" description="One email per certificate, alert stage and recipient" className="mt-6" flush>
        {alerts.length === 0 ? (
          <EmptyState title="No alerts yet">Alerts start 30 days before expiry, by default.</EmptyState>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Alerts for {host}</caption>
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <th scope="col" className="px-5 py-3 font-medium">Stage</th>
                  <th scope="col" className="px-5 py-3 font-medium">Recipient</th>
                  <th scope="col" className="px-5 py-3 font-medium">Status</th>
                  <th scope="col" className="px-5 py-3 font-medium">When</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {alerts.map((n) => (
                  <tr key={n.id}>
                    <td className="whitespace-nowrap px-5 py-3">
                      <StatusBadge status={n.severity} /> <span className="ml-1 text-muted-foreground">{n.thresholdDays === 0 ? "expired" : `${n.thresholdDays}-day`}</span>
                    </td>
                    <td className="px-5 py-3 text-foreground">{n.recipient}</td>
                    <td className="px-5 py-3">
                      <StatusBadge status={n.status} />
                      {n.lastError && n.status !== "sent" && <div className="mt-1 max-w-xs truncate text-xs text-muted-foreground" title={n.lastError}>{n.lastError}</div>}
                    </td>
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

      <Panel title="Check history" description={checks.length === 1 ? "Latest check" : `Last ${checks.length} checks`} className="mt-6" flush>
        {checks.length === 0 ? (
          <EmptyState title="Not checked yet" />
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Check history for {host}</caption>
              <thead>
                <tr className="border-b border-border text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <th scope="col" className="px-5 py-3 font-medium">Checked</th>
                  <th scope="col" className="px-5 py-3 font-medium">Result</th>
                  <th scope="col" className="px-5 py-3 text-right font-medium">Days left</th>
                  <th scope="col" className="px-5 py-3 text-right font-medium">Took</th>
                  <th scope="col" className="px-5 py-3 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {checks.map((c) => (
                  <tr key={c.id}>
                    <td className="whitespace-nowrap px-5 py-3 text-muted-foreground">{formatDateTime(c.checkedAt)}</td>
                    <td className="px-5 py-3"><StatusBadge status={c.status} /></td>
                    <td className="px-5 py-3 text-right tabular-nums text-foreground">{c.daysRemaining ?? "—"}</td>
                    <td className="px-5 py-3 text-right tabular-nums text-muted-foreground">{c.durationMs} ms</td>
                    <td className="max-w-xs truncate px-5 py-3 text-xs text-muted-foreground" title={c.error ?? c.fingerprintSha256 ?? ""}>
                      {c.error ? (c.outcome === "success" ? `Warning: ${c.error}` : `${c.errorCode}: ${c.error}`) : c.fingerprintSha256?.slice(0, 23) ?? ""}
                    </td>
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
