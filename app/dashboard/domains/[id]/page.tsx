import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft, ShieldPlus } from "lucide-react"
import { checkMyDomain, removeMyDomain, updateMyDomain } from "@/app/dashboard/actions"
import { CheckNowButton, DeleteDomainButton, DomainSettingsForm } from "@/components/monitoring/controls"
import { DomainDetail } from "@/components/monitoring/domain-detail"
import { generatorHref } from "@/components/monitoring/domain-list"
import { Button } from "@/components/ui/button"
import { StatusBadge } from "@/components/monitoring/status-badge"
import { PageHeader } from "@/components/monitoring/ui"
import { MIN_USER_INTERVAL_MINUTES, getUserDomain } from "@/lib/accounts/domains"
import { requireUser } from "@/lib/accounts/request"
import { relativeTime } from "@/lib/admin/format"
import { domainChecks, domainNotifications } from "@/lib/admin/queries"
import { getDb } from "@/lib/db/client"
import { getMonitorConfig } from "@/lib/monitoring/config"
import { UUID } from "@/lib/monitoring/form"

export const metadata = { title: "Domain" }

export default async function MyDomainPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const user = await requireUser(`/dashboard/domains/${UUID.test(id) ? id : ""}`)
  if (!UUID.test(id)) notFound()

  const db = getDb()
  // Another user's domain is a 404, exactly like one that doesn't exist.
  const domain = await getUserDomain(db, user, id)
  if (!domain) notFound()
  const [checks, alerts] = await Promise.all([domainChecks(db, id), domainNotifications(db, id)])
  const host = domain.port === 443 ? domain.hostname : `${domain.hostname}:${domain.port}`
  const needsCert = domain.enabled && ["expiring", "expired", "invalid"].includes(domain.status)

  return (
    <>
      <Link href="/dashboard" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden="true" />
        Your domains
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
            <Button asChild variant={needsCert ? "default" : "outline"} className="gap-2">
              <Link href={generatorHref(domain.hostname)}>
                <ShieldPlus className="size-4" aria-hidden="true" />
                {needsCert ? "Renew certificate" : "Generate SSL"}
              </Link>
            </Button>
            <CheckNowButton id={domain.id} action={checkMyDomain} size="default" />
            <DeleteDomainButton id={domain.id} hostname={host} action={removeMyDomain} redirectTo="/dashboard" />
          </>
        }
      />
      {needsCert && (
        <div role="status" className="mb-6 flex flex-col gap-3 rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
          <p className="text-muted-foreground">
            <span className="font-medium text-foreground">
              {domain.status === "expiring" ? `This certificate expires in ${domain.daysRemaining} day${domain.daysRemaining === 1 ? "" : "s"}.` : "This certificate needs replacing."}
            </span>{" "}
            Generate a free Let&apos;s Encrypt certificate for {domain.hostname} in a few minutes, then install it and run a check.
          </p>
          <Button asChild size="sm" className="shrink-0 gap-2">
            <Link href={generatorHref(domain.hostname)}>
              <ShieldPlus className="size-4" aria-hidden="true" />
              Renew now
            </Link>
          </Button>
        </div>
      )}
      <DomainDetail
        domain={domain}
        checks={checks}
        alerts={alerts}
        settings={
          <DomainSettingsForm
            action={updateMyDomain}
            intervalHint={`${MIN_USER_INTERVAL_MINUTES} to 10080. 1440 = daily.`}
            id={domain.id}
            label={domain.label}
            recipients={domain.recipients}
            thresholds={domain.notifyThresholds}
            defaultThresholds={getMonitorConfig().thresholds}
            intervalMinutes={domain.checkIntervalMinutes}
            notifyEnabled={domain.notifyEnabled}
            enabled={domain.enabled}
          />
        }
      />
    </>
  )
}
