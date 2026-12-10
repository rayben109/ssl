import Link from "next/link"
import { ShieldPlus } from "lucide-react"
import { CheckNowButton } from "@/components/monitoring/controls"
import { StatusBadge } from "@/components/monitoring/status-badge"
import { DaysLeft, EmptyState } from "@/components/monitoring/ui"
import type { IdAction } from "@/lib/action-state"
import { formatDate, formatDateTime, relativeTime } from "@/lib/admin/format"
import type { DomainWithRecipients } from "@/lib/monitoring/registry"

/** Problems first, then soonest expiry. */
export function byUrgency(a: DomainWithRecipients, b: DomainWithRecipients) {
  const rank = (d: DomainWithRecipients) =>
    !d.enabled ? 4 : d.status === "error" || d.status === "expired" || d.status === "invalid" ? 0 : d.status === "expiring" ? 1 : d.status === "pending" ? 2 : 3
  return rank(a) - rank(b) || (a.daysRemaining ?? 1e9) - (b.daysRemaining ?? 1e9) || a.hostname.localeCompare(b.hostname)
}

const hostOf = (d: DomainWithRecipients) => (d.port === 443 ? d.hostname : `${d.hostname}:${d.port}`)

const NEEDS_CERT = new Set(["expiring", "expired", "invalid"])

/** Link into the public SSL generator with the domain filled in. */
export const generatorHref = (hostname: string) => `/ssl-generator?domain=${encodeURIComponent(hostname)}#generator`

function GenerateLink({ d }: { d: DomainWithRecipients }) {
  const urgent = d.enabled && NEEDS_CERT.has(d.status)
  return (
    <Link
      href={generatorHref(d.hostname)}
      title={`Generate a free SSL certificate for ${d.hostname}`}
      className={
        urgent
          ? "inline-flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-xs font-medium text-accent-foreground hover:bg-accent/90"
          : "inline-flex h-8 items-center gap-1.5 rounded-md border border-border px-3 text-xs font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
      }
    >
      <ShieldPlus className="size-3.5" aria-hidden="true" />
      {urgent ? "Renew" : "Generate SSL"}
    </Link>
  )
}

/** Domains as a table on md+ and as cards below; shared by both dashboards. */
export function DomainList({
  domains,
  basePath,
  checkAction,
  owners,
  showGenerate,
  empty,
}: {
  domains: DomainWithRecipients[]
  basePath: string
  checkAction: IdAction
  /** domain id -> owner email; shows an Owner column when given. */
  owners?: Record<string, string>
  /** Adds a "Generate SSL" / "Renew" link to the public generator on each row. */
  showGenerate?: boolean
  empty: React.ReactNode
}) {
  return (
    <>
      {domains.length === 0 ? (
          <EmptyState title="No domains yet">{empty}</EmptyState>
        ) : (
          <>
            {/* Table on md+ */}
            <div className="relative hidden overflow-x-auto md:block">
              <table className="w-full text-sm">
                <caption className="sr-only">Monitored domains</caption>
                <thead>
                  <tr className="border-b border-border text-left text-xs uppercase tracking-wider text-muted-foreground">
                    <th scope="col" className="px-5 py-3 font-medium">Domain</th>
                    <th scope="col" className="px-5 py-3 font-medium">Status</th>
                    <th scope="col" className="px-5 py-3 text-right font-medium">Expires in</th>
                    <th scope="col" className="px-5 py-3 font-medium">Last checked</th>
                    {owners && <th scope="col" className="px-5 py-3 font-medium">Owner</th>}
                    <th scope="col" className="px-5 py-3 font-medium">Alerts</th>
                    <th scope="col" className="px-5 py-3"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {domains.map((d) => (
                    <tr key={d.id} className="transition-colors hover:bg-muted/40">
                      <td className="max-w-[260px] px-5 py-4">
                        <Link href={`${basePath}/${d.id}`} className="block truncate font-mono text-[13px] font-medium text-foreground hover:text-accent hover:underline">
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
                      {owners && (
                        <td className="max-w-[200px] truncate px-5 py-4 text-muted-foreground" title={owners[d.id] ?? "Platform"}>
                          {owners[d.id] ?? "Platform"}
                        </td>
                      )}
                      <td className="whitespace-nowrap px-5 py-4 text-muted-foreground">
                        {!d.notifyEnabled ? "Off" : d.recipients.length ? `${d.recipients.length} recipient${d.recipients.length === 1 ? "" : "s"}` : <span className="text-amber-600 dark:text-amber-400">No recipients</span>}
                      </td>
                      <td className="px-5 py-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          {showGenerate && <GenerateLink d={d} />}
                          <CheckNowButton id={d.id} action={checkAction} />
                        </div>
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
                    <Link href={`${basePath}/${d.id}`} className="min-w-0 truncate font-mono text-sm font-medium text-foreground hover:underline">
                      {hostOf(d)}
                    </Link>
                    <StatusBadge status={d.enabled ? d.status : "paused"} />
                  </div>
                  <dl className="grid grid-cols-2 gap-2 text-sm">
                    <dt className="text-muted-foreground">Expires in</dt>
                    <dd className="text-right"><DaysLeft days={d.daysRemaining} status={d.status} /></dd>
                    <dt className="text-muted-foreground">Last checked</dt>
                    <dd className="text-right text-muted-foreground">{relativeTime(d.lastCheckedAt)}</dd>
                    {owners && (
                      <>
                        <dt className="text-muted-foreground">Owner</dt>
                        <dd className="truncate text-right text-muted-foreground">{owners[d.id] ?? "Platform"}</dd>
                      </>
                    )}
                    <dt className="text-muted-foreground">Alerts</dt>
                    <dd className="text-right text-muted-foreground">{!d.notifyEnabled ? "Off" : `${d.recipients.length} recipient${d.recipients.length === 1 ? "" : "s"}`}</dd>
                  </dl>
                  <div className="flex flex-wrap gap-2">
                    <CheckNowButton id={d.id} action={checkAction} />
                    {showGenerate && <GenerateLink d={d} />}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
    </>
  )
}
