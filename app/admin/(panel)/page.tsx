import Link from "next/link"
import { Activity, BellRing, FileBadge, Globe, UserCheck, Users } from "lucide-react"
import { DailyBars, MonthlyBars } from "@/components/admin/daily-bars"
import { EmptyState, PageHeader, Panel, StatTile } from "@/components/monitoring/ui"
import { platformStats } from "@/lib/admin/analytics"
import { requireAdmin } from "@/lib/admin/guard"
import { getDb, isDatabaseConfigured } from "@/lib/db/client"

export const metadata = { title: "Overview" }

const nf = new Intl.NumberFormat("en-US")
const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "—")

/** "+3 vs previous 30 days" with an arrow and sign, so the trend never relies on colour. */
function Trend({ now, prev, period }: { now: number; prev: number; period: string }) {
  const diff = now - prev
  if (diff === 0) return <>No change vs {period}</>
  const up = diff > 0
  return (
    <>
      <span className={up ? "font-medium text-emerald-600 dark:text-emerald-400" : "font-medium text-red-600 dark:text-red-400"}>
        {up ? "↑" : "↓"} {up ? "+" : "−"}
        {nf.format(Math.abs(diff))}
      </span>{" "}
      vs {period}
    </>
  )
}

export default async function AdminOverviewPage() {
  await requireAdmin()

  if (!isDatabaseConfigured()) {
    return (
      <>
        <PageHeader title="Overview" />
        <Panel>
          <EmptyState title="No database configured">Set DATABASE_URL and run the migrations.</EmptyState>
        </Panel>
      </>
    )
  }

  const s = await platformStats(getDb())
  const { users, domains, usage, alerts, daily } = s
  const period = `previous ${s.days} days`

  return (
    <>
      <PageHeader
        title="Overview"
        description={`Platform growth and usage. "Active" means signed in or used the site while signed in; days are UTC.`}
        actions={
          <Link href="/admin/users" className="text-sm font-medium text-accent hover:underline">
            View users
          </Link>
        }
      />

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="Total users" value={nf.format(users.total)} hint={<Trend now={users.new} prev={users.newPrev} period={period} />} icon={Users} />
        <StatTile
          label="Monthly active users"
          value={nf.format(users.mau)}
          hint={<Trend now={users.mau} prev={users.mauPrev} period={period} />}
          icon={Activity}
        />
        <StatTile
          label="Domains monitored"
          value={nf.format(domains.total)}
          hint={`${nf.format(domains.customer)} by customers · ${nf.format(domains.platform)} platform`}
          icon={Globe}
        />
        <StatTile
          label="Certificates issued"
          value={nf.format(usage.certsAllTime)}
          hint={`${nf.format(usage.certs)} in the last ${s.days} days`}
          icon={FileBadge}
        />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatTile label="New users" value={nf.format(users.new)} hint={`Last ${s.days} days`} icon={Users} />
        <StatTile
          label="Active today / this week"
          value={`${nf.format(users.dau)} / ${nf.format(users.wau)}`}
          hint={`Stickiness (DAU ÷ MAU): ${pct(users.dau, users.mau)}`}
          icon={Activity}
        />
        <StatTile
          label="Activated users"
          value={pct(users.activated, users.total)}
          hint={`${nf.format(users.activated)} of ${nf.format(users.total)} monitor at least one domain`}
          icon={UserCheck}
        />
        <StatTile
          label="Expiry alerts sent"
          value={nf.format(alerts.sent)}
          hint={alerts.failed ? `${nf.format(alerts.failed)} failed in the last ${s.days} days` : `None failed in the last ${s.days} days`}
          icon={BellRing}
          tone={alerts.failed ? "warn" : "default"}
        />
      </div>

      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <DailyBars title="New users" unit="sign-ups" total={`${nf.format(users.new)} in ${s.days} days`} data={daily.signups} />
        <DailyBars title="Daily active users" unit="active users" total={`${nf.format(users.mau)} distinct in ${s.days} days`} data={daily.active} />
        <DailyBars
          title="Certificates issued"
          unit="certificates"
          total={usage.certs ? `${nf.format(usage.certs)} · ${pct(usage.certsSignedIn, usage.certs)} by signed-in users` : `0 in ${s.days} days`}
          data={daily.certificates}
        />
        <DailyBars title="SSL checks" unit="checks" total={`${nf.format(usage.checks)} in ${s.days} days`} data={daily.checks} />
      </div>

      <Panel title="Monthly active users" description="Distinct users active in each calendar month" className="mt-6">
        <MonthlyBars data={s.monthlyActive} />
      </Panel>
    </>
  )
}
