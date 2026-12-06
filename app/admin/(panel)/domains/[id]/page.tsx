import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { checkNowAction, deleteDomainAction, updateDomainAction } from "@/app/admin/actions"
import { CheckNowButton, DeleteDomainButton, DomainSettingsForm } from "@/components/monitoring/controls"
import { DomainDetail } from "@/components/monitoring/domain-detail"
import { StatusBadge } from "@/components/monitoring/status-badge"
import { PageHeader } from "@/components/monitoring/ui"
import { relativeTime } from "@/lib/admin/format"
import { requireAdmin } from "@/lib/admin/guard"
import { domainChecks, domainNotifications, domainOwner } from "@/lib/admin/queries"
import { getDb, isDatabaseConfigured } from "@/lib/db/client"
import { getMonitorConfig } from "@/lib/monitoring/config"
import { UUID } from "@/lib/monitoring/form"
import { getDomain } from "@/lib/monitoring/registry"

export const metadata = { title: "Domain" }

export default async function DomainPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAdmin()
  const { id } = await params
  if (!UUID.test(id) || !isDatabaseConfigured()) notFound()

  const db = getDb()
  const domain = await getDomain(db, id)
  if (!domain) notFound()
  const [checks, alerts, owner] = await Promise.all([domainChecks(db, id), domainNotifications(db, id), domainOwner(db, domain.ownerId)])
  const host = domain.port === 443 ? domain.hostname : `${domain.hostname}:${domain.port}`

  return (
    <>
      <Link href="/admin/domains" className="mb-4 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden="true" />
        All domains
      </Link>
      <PageHeader
        title={host}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={domain.enabled ? domain.status : "paused"} />
            {domain.label && <span>{domain.label}</span>}
            <span>· {owner ? <>owned by {owner}</> : "platform domain"}</span>
            <span>· checked {relativeTime(domain.lastCheckedAt)}</span>
          </span>
        }
        actions={
          <>
            <CheckNowButton id={domain.id} action={checkNowAction} size="default" />
            <DeleteDomainButton id={domain.id} hostname={host} action={deleteDomainAction} redirectTo="/admin/domains" />
          </>
        }
      />
      <DomainDetail
        domain={domain}
        checks={checks}
        alerts={alerts}
        settings={
          <DomainSettingsForm
            action={updateDomainAction}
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
