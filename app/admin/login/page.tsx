import Image from "next/image"
import Link from "next/link"
import { redirect } from "next/navigation"
import { ShieldCheck } from "lucide-react"
import { isAdmin } from "@/lib/admin/guard"
import { adminConfigProblem } from "@/lib/admin/session"
import { siteConfig } from "@/lib/site-config"
import { LoginForm } from "./login-form"

export const metadata = { title: "Sign in" }

export default async function LoginPage() {
  if (await isAdmin()) redirect("/admin")
  const problem = adminConfigProblem()

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden px-4 py-16">
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <div className="absolute left-1/2 top-0 size-[560px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent/10 blur-3xl" />
      </div>
      <div className="relative w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <Image src={siteConfig.logo} alt="" width={48} height={48} className="rounded-full" priority />
          <h1 className="mt-5 text-2xl font-semibold tracking-tight text-foreground">{siteConfig.name} Admin</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">Certificate monitoring dashboard</p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-6 shadow-sm">
          {problem ? (
            <p role="alert" className="text-sm text-muted-foreground">
              Sign-in is disabled. {problem}
            </p>
          ) : (
            <LoginForm />
          )}
          <div className="mt-5 border-t border-border pt-5 text-center text-sm">
            <Link href="/login?next=/admin" className="font-medium text-accent hover:underline">
              Sign in with your admin email instead
            </Link>
          </div>
        </div>
        <p className="mt-6 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
          <ShieldCheck className="size-3.5" aria-hidden="true" />
          Sessions expire after 12 hours
        </p>
      </div>
    </main>
  )
}
