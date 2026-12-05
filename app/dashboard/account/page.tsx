import { PageHeader, Panel } from "@/components/monitoring/ui"
import { DeleteAccountForm } from "@/components/account/delete-account-form"
import { countUserDomains, domainLimitFor } from "@/lib/accounts/domains"
import { requireUser } from "@/lib/accounts/request"
import { formatDate } from "@/lib/admin/format"
import { getDb } from "@/lib/db/client"
import { deleteMyAccount } from "../actions"

export const metadata = { title: "Account" }

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 truncate text-right text-foreground">{children}</dd>
    </div>
  )
}

export default async function AccountPage() {
  const user = await requireUser("/dashboard/account")
  const used = await countUserDomains(getDb(), user.id)
  return (
    <>
      <PageHeader title="Account" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Your details">
          <dl className="divide-y divide-border">
            <Row label="Email">{user.email}</Row>
            <Row label="Plan">Free</Row>
            <Row label="Domains">
              {used} of {domainLimitFor(user)}
            </Row>
            <Row label="Member since">{formatDate(user.createdAt)}</Row>
          </dl>
          <p className="mt-4 text-xs text-muted-foreground">
            You sign in with a one-time link sent to this address. To use a different email, create a new account with it.
          </p>
        </Panel>
        <Panel title="Delete account">
          <p className="mb-4 text-sm text-muted-foreground">
            Deletes your account and every domain you monitor, with their check and alert history. This can&apos;t be undone.
          </p>
          <DeleteAccountForm email={user.email} action={deleteMyAccount} />
        </Panel>
      </div>
    </>
  )
}
