import Link from "next/link"
import { AlertTriangle, CalendarClock, Globe, ShieldCheck, ShieldPlus } from "lucide-react"
import { AddDomainForm, RunAllButton } from "@/components/monitoring/controls"
import { DomainList, byUrgency } from "@/components/monitoring/domain-list"
import { Button } from "@/components/ui/button"
import { DaysLeft, PageHeader, Panel, StatTile } from "@/components/monitoring/ui"
import { domainLimitFor, isAdminAccount, listUserDomains } from "@/lib/accounts/domains"
import { requireUser } from "@/lib/accounts/request"
import { formatDate } from "@/lib/admin/format"
import { isValidDomain, normalizeDomain } from "@/lib/domain"
import { getDb } from "@/lib/db/client"
import { siteConfig } from "@/lib/site-config"
import { addMyDomain, checkAllMyDomains, checkMyDomain } from "./actions"

export const metadata = { title: "Domains" }
// "Check all" runs certificate checks inside a server action on this page.
export const maxDuration = 60

const ATTENTION = new Set(["expiring", "expired", "invalid", "error"])

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ add?: string }> }) {
  const user = await requireUser("/dashboard")
  const admin = isAdminAccount(user)
  const domains = (await listUserDomains(getDb(), user)).sort(byUrgency)
  const limit = domainLimitFor(user)
  // Platform domains don't count against anyone's plan.
  const used = domains.filter((d) => d.ownerId === user.id).length
  const atLimit = used >= limit

  // Arriving from the SSL generator: /dashboard?add=example.com
  const { add } = await searchParams
  const addHost = add ? normalizeDomain(add) : ""
  const suggested = addHost && isValidDomain(addHost) && !domains.some((d) => d.hostname === addHost) ? addHost : undefined
  const owners = admin ? Object.fromEntries(domains.map((d) => [d.id, d.ownerId === user.id ? "You" : "Platform"])) : undefined

  const active = domains.filter((d) => d.enabled)
  const healthy = active.filter((d) => d.status === "valid").length
  const attention = active.filter((d) => ATTENTION.has(d.status))
  const nextExpiry = active
    .filter((d) => d.validTo && d.status !== "error")
    .sort((a, b) => a.validTo!.getTime() - b.validTo!.getTime())[0]

  return (
    <>
      <PageHeader
        title={admin ? "All domains" : "Your domains"}
        description={
          admin
            ? "Platform domains and your own, checked daily. You're signed in as an admin."
            : "We check each certificate daily and email you before it expires."
        }
        actions={
          <Button asChild className="gap-2">
            <Link href="/ssl-generator#generator">
              <ShieldPlus className="size-4" aria-hidden="true" />
              Generate SSL
            </Link>
          </Button>
        }
      />

      {domains.length > 0 && (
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
          suggested ? (
            <span>Your certificate for <span className="font-mono text-foreground">{suggested}</span> is issued. Add it so we email you before it expires.</span>
          ) : admin ? (
            "Admin account · no domain limit"
          ) : (
            <span className="flex items-center gap-3">
              <span>
                {used} of {limit} domains used
              </span>
              <span className="h-1.5 w-24 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                <span className={`block h-full rounded-full ${atLimit ? "bg-amber-500" : "bg-accent"}`} style={{ width: `${limit ? Math.min(100, (used / limit) * 100) : 100}%` }} />
              </span>
            </span>
          )
        }
        className={suggested ? "border-accent/40 ring-1 ring-accent/20" : undefined}
      >
        {atLimit ? (
          <p className="text-sm text-muted-foreground">
            You&apos;re using all {limit} domains on the free plan. Remove one to add another, or{" "}
            <a href={`mailto:${siteConfig.supportEmail}`} className="font-medium text-accent hover:underline">contact us</a> for more.
          </p>
        ) : (
          <AddDomainForm action={addMyDomain} recipientsPlaceholder={`Leave blank to use ${user.email}`} defaultHostname={suggested} />
        )}
      </Panel>

      <Panel
        title="Domains"
        description={domains.length ? `${domains.length} monitored · sorted by urgency` : undefined}
        actions={domains.length > 1 ? <RunAllButton action={checkAllMyDomains} label="Check all" pendingLabel="Checking all…" variant="outline" /> : undefined}
        className="mt-6"
        flush
      >
        <DomainList
          domains={domains}
          basePath="/dashboard/domains"
          checkAction={checkMyDomain}
          owners={owners}
          showGenerate
          empty={
            <span className="inline-flex items-center gap-1.5">
              <Globe className="size-4" aria-hidden="true" /> Add your first domain above, or{" "}
              <Link href="/ssl-generator#generator" className="font-medium text-accent hover:underline">generate a free certificate</Link> first.
            </span>
          }
        />
      </Panel>
    </>
  )
}
