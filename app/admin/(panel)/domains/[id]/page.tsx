import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { CheckNowButton, DeleteDomainButton, DomainSettingsForm } from "@/components/admin/controls"
import { StatusBadge } from "@/components/admin/status-badge"
import { DaysLeft, EmptyState, PageHeader, Panel } from "@/components/admin/ui"
import { formatDateTime, relativeTime } from "@/lib/admin/format"
import { requireAdmin } from "@/lib/admin/guard"
import { domainChecks, domainNotifications } from "@/lib/admin/queries"
import { getDb, isDatabaseConfigured } from "@/lib/db/client"
import { getMonitorConfig } from "@/lib/monitoring/config"
import { getDomain } from "@/lib/monitoring/registry"

export const metadata = { title: "Domain" }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function Fact({ label, children, mono }: { label: string; children: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2.5 text-sm">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className={`min-w-0 break-words text-right text-foreground ${mono ? "font-mono text-xs leading-5" : ""}`}>{children}</dd>
    </div>
  )
}

const yesNo = (v: boolean | null, yes: string, no: string) => (v === null ? "—" : v ? yes : no)

export default async function DomainPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin()
  const { id } = await params
  if (!UUID.test(id) || !isDatabaseConfigured()) notFound()

  const db = getDb()
  const domain = await getDomain(db, id)
  if (!domain) notFound()
  const [checks, alerts] = await Promise.all([domainChecks(db, id), domainNotifications(db, id)])
  const host = domain.port === 443 ? domain.hostname : `${domain.hostname}:${domain.port}`

  return (
    <>
      <Link href="/admin" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden="true" />
        All domains
      </Link>
      <PageHeader
        title={host}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={domain.enabled ? domain.status : "paused"} />
            {domain.label && <span>{domain.label}</span>}
            <span>· checked {relativeTime(domain.lastCheckedAt)}</span>
          </span>
        }
        actions={
          <>
            <CheckNowButton id={domain.id} size="default" />
            <DeleteDomainButton id={domain.id} hostname={host} />
          </>
        }
      />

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
          <DomainSettingsForm
            id={domain.id}
            label={domain.label}
            recipients={domain.recipients}
            thresholds={domain.notifyThresholds}
            defaultThresholds={getMonitorConfig().thresholds}
            intervalMinutes={domain.checkIntervalMinutes}
            notifyEnabled={domain.notifyEnabled}
            enabled={domain.enabled}
          />
          <p className="mt-4 text-xs text-muted-foreground">Next scheduled check {relativeTime(domain.nextCheckAt)}.</p>
        </Panel>
      </div>

      <Panel title="Alerts" description="One email per certificate, alert stage and recipient" className="mt-6" flush>
        {alerts.length === 0 ? (
          <EmptyState title="No alerts yet">Alerts start 30 days before expiry, by default.</EmptyState>
        ) : (
          <div className="overflow-x-auto">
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
          <div className="overflow-x-auto">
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
                      {c.error ? `${c.errorCode}: ${c.error}` : c.fingerprintSha256?.slice(0, 23) ?? ""}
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
