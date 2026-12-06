import Link from "next/link"
import { redirect } from "next/navigation"
import { AuthShell } from "@/components/account/auth-shell"
import { getCurrentUser, safeNext } from "@/lib/accounts/request"
import { defaultDomainLimit } from "@/lib/accounts/domains"
import { siteConfig } from "@/lib/site-config"
import { LoginForm } from "./login-form"

export const metadata = { title: `Sign in · ${siteConfig.name}`, robots: { index: false } }
export const dynamic = "force-dynamic"

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams
  if (await getCurrentUser()) redirect(safeNext(next))
  const limit = defaultDomainLimit()

  return (
    <AuthShell
      title={`Sign in to ${siteConfig.name}`}
      subtitle={`Monitor up to ${limit} domains free. We'll email you before any certificate expires.`}
      footer={
        <>
          No password needed: we email you a one-time link. New here? The same link creates your account.
          <br />
          By continuing you agree to the{" "}
          <Link href="/terms" className="underline hover:text-foreground">Terms</Link> and{" "}
          <Link href="/privacy" className="underline hover:text-foreground">Privacy Policy</Link>.
        </>
      }
    >
      <LoginForm next={safeNext(next)} />
    </AuthShell>
  )
}
