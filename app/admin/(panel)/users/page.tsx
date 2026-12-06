import { setUserDisabledAction, setUserLimitAction } from "@/app/admin/actions"
import { UserDisableButton, UserLimitForm } from "@/components/admin/user-controls"
import { StatusBadge } from "@/components/monitoring/status-badge"
import { EmptyState, PageHeader, Panel } from "@/components/monitoring/ui"
import { defaultDomainLimit } from "@/lib/accounts/domains"
import { listUsersWithStats } from "@/lib/admin/analytics"
import { formatDate, formatDateTime, relativeTime } from "@/lib/admin/format"
import { requireAdmin } from "@/lib/admin/guard"
import { getDb, isDatabaseConfigured } from "@/lib/db/client"

export const metadata = { title: "Users" }

export default async function UsersPage() {
  await requireAdmin()
  const users = isDatabaseConfigured() ? await listUsersWithStats(getDb()) : []
  const defaultLimit = defaultDomainLimit()

  return (
    <>
      <PageHeader
        title="Users"
        description={`Newest first. The free plan allows ${defaultLimit} domains; set a number to override it for one user, or leave it blank for the default.`}
      />
      <Panel title="Customers" description={`${users.length} shown`} flush>
        {users.length === 0 ? (
          <EmptyState title="No users yet">People appear here after they first sign in.</EmptyState>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full text-sm">
              <caption className="sr-only">Customer accounts</caption>
              <thead>
                <tr className="whitespace-nowrap border-b border-border text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <th scope="col" className="px-5 py-3 font-medium">Email</th>
                  <th scope="col" className="px-5 py-3 font-medium">Joined</th>
                  <th scope="col" className="px-5 py-3 font-medium">Last active</th>
                  <th scope="col" className="px-5 py-3 text-right font-medium">Domains</th>
                  <th scope="col" className="px-5 py-3 text-right font-medium">Certificates</th>
                  <th scope="col" className="px-5 py-3 font-medium">Manage</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {users.map((u) => (
                  <tr key={u.id} className="transition-colors hover:bg-muted/40">
                    <td className="max-w-[260px] px-5 py-3">
                      <div className="truncate font-medium text-foreground" title={u.email}>{u.email}</div>
                      {u.disabled && <StatusBadge status="disabled" />}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-muted-foreground">{formatDate(u.createdAt)}</td>
                    <td className="whitespace-nowrap px-5 py-3 text-muted-foreground" title={formatDateTime(u.lastSeenAt)}>
                      {u.lastSeenAt ? relativeTime(u.lastSeenAt) : "Never"}
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums text-foreground">
                      {u.domains} <span className="text-muted-foreground">/ {u.domainLimit ?? defaultLimit}</span>
                    </td>
                    <td className="px-5 py-3 text-right tabular-nums text-foreground">{u.certificates}</td>
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2">
                        <UserLimitForm id={u.id} email={u.email} limit={u.domainLimit} defaultLimit={defaultLimit} action={setUserLimitAction} />
                        <UserDisableButton id={u.id} email={u.email} disabled={u.disabled} action={setUserDisabledAction} />
                      </div>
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
