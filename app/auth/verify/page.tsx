import Link from "next/link"
import { AuthShell } from "@/components/account/auth-shell"
import { safeNext } from "@/lib/accounts/request"
import { siteConfig } from "@/lib/site-config"
import { ConfirmForm } from "./confirm-form"

export const metadata = {
  title: `Confirm sign-in · ${siteConfig.name}`,
  robots: { index: false },
  // Keep the one-time token out of Referer headers.
  referrer: "no-referrer" as const,
}
export const dynamic = "force-dynamic"

/**
 * The link only opens this page; signing in needs a click (a POST). Email
 * security scanners often open links automatically, and would otherwise use
 * up the one-time token before the person does.
 */
export default async function VerifyPage({ searchParams }: { searchParams: Promise<{ token?: string; next?: string }> }) {
  const { token, next } = await searchParams
  return (
    <AuthShell title="Confirm sign-in" subtitle={`Continue to your ${siteConfig.name} dashboard.`}>
      {token ? (
        <ConfirmForm token={token} next={safeNext(next)} />
      ) : (
        <p className="text-sm text-muted-foreground">
          This sign-in link is incomplete. <Link href="/login" className="font-medium text-accent hover:underline">Request a new one</Link>.
        </p>
      )}
    </AuthShell>
  )
}
