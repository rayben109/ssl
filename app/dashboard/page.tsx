import { AlertTriangle, CalendarClock, Globe, ShieldCheck } from "lucide-react"
import { AddDomainForm } from "@/components/monitoring/controls"
import { DomainList, byUrgency } from "@/components/monitoring/domain-list"
import { DaysLeft, PageHeader, Panel, StatTile } from "@/components/monitoring/ui"
import { domainLimitFor, listUserDomains } from "@/lib/accounts/domains"
import { requireUser } from "@/lib/accounts/request"
import { formatDate } from "@/lib/admin/format"
import { getDb } from "@/lib/db/client"
import { siteConfig } from "@/lib/site-config"
import { addMyDomain, checkMyDomain } from "./actions"

export const metadata = { title: "Domains" }

const ATTENTION = new Set(["expiring", "expired", "invalid", "error"])

export default async function DashboardPage() {
  const user = await requireUser("/dashboard")
  const domains = (await listUserDomains(getDb(), user.id)).sort(byUrgency)
  const limit = domainLimitFor(user)
  const used = domains.length
  const atLimit = used >= limit

  const active = domains.filter((d) => d.enabled)
  const healthy = active.filter((d) => d.status === "valid").length
  const attention = active.filter((d) => ATTENTION.has(d.status))
  const nextExpiry = active
    .filter((d) => d.validTo && d.status !== "error")
    .sort((a, b) => a.validTo!.getTime() - b.validTo!.getTime())[0]

  return (
    <>
      <PageHeader
        title="Your domains"
        description="We check each certificate daily and email you before it expires."
      />

      {used > 0 && (
        <div className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
          <StatTile label="Healthy" value={healthy} hint={`of ${active.length} active`} icon={ShieldCheck} tone={healthy ? "good" : "default"} />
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
            hint={nextExpiry ? `${nextExpiry.hostname} · ${formatDate(nextExpiry.validTo)}` : "No certificates read yet"}
            icon={CalendarClock}
          />
        </div>
      )}

      <Panel
        title="Add a domain"
        description={
          <span className="flex items-center gap-3">
            <span>
              {used} of {limit} domains used
            </span>
            <span className="h-1.5 w-24 overflow-hidden rounded-full bg-muted" aria-hidden="true">
              <span className={`block h-full rounded-full ${atLimit ? "bg-amber-500" : "bg-accent"}`} style={{ width: `${limit ? Math.min(100, (used / limit) * 100) : 100}%` }} />
            </span>
          </span>
        }
      >
        {atLimit ? (
          <p className="text-sm text-muted-foreground">
            You&apos;re using all {limit} domains on the free plan. Remove one to add another, or{" "}
            <a href={`mailto:${siteConfig.supportEmail}`} className="font-medium text-accent hover:underline">contact us</a> for more.
          </p>
        ) : (
          <AddDomainForm action={addMyDomain} recipientsPlaceholder={`Leave blank to use ${user.email}`} />
        )}
      </Panel>

      <Panel title="Domains" description={used ? `${used} monitored · sorted by urgency` : undefined} className="mt-6" flush>
        <DomainList
          domains={domains}
          basePath="/dashboard/domains"
          checkAction={checkMyDomain}
          empty={
            <span className="inline-flex items-center gap-1.5">
              <Globe className="size-4" aria-hidden="true" /> Add your first domain above to start monitoring it.
            </span>
          }
        />
      </Panel>
    </>
  )
}
