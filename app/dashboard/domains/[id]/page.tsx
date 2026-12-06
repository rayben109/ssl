import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { checkMyDomain, removeMyDomain, updateMyDomain } from "@/app/dashboard/actions"
import { CheckNowButton, DeleteDomainButton, DomainSettingsForm } from "@/components/monitoring/controls"
import { DomainDetail } from "@/components/monitoring/domain-detail"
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
  const domain = await getUserDomain(db, user.id, id)
  if (!domain) notFound()
  const [checks, alerts] = await Promise.all([domainChecks(db, id), domainNotifications(db, id)])
  const host = domain.port === 443 ? domain.hostname : `${domain.hostname}:${domain.port}`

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
            <CheckNowButton id={domain.id} action={checkMyDomain} size="default" />
            <DeleteDomainButton id={domain.id} hostname={host} action={removeMyDomain} redirectTo="/dashboard" />
          </>
        }
      />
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
