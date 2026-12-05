import Image from "next/image"
import Link from "next/link"
import { siteConfig } from "@/lib/site-config"

/** Centered card layout shared by the sign-in screens. */
export function AuthShell({ title, subtitle, children, footer }: { title: string; subtitle?: React.ReactNode; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden px-4 py-16">
      <div className="pointer-events-none absolute inset-0" aria-hidden="true">
        <div className="absolute left-1/2 top-0 size-[560px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent/10 blur-3xl" />
      </div>
      <div className="relative w-full max-w-sm">
        <Link href="/ssl-generator" className="mb-8 flex flex-col items-center text-center">
          <Image src={siteConfig.logo} alt={`${siteConfig.name} home`} width={44} height={44} className="rounded-full" priority />
        </Link>
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
          {subtitle && <p className="mt-1.5 text-sm text-muted-foreground">{subtitle}</p>}
        </div>
        <div className="rounded-2xl border border-border bg-card p-6 shadow-sm">{children}</div>
        {footer && <div className="mt-6 text-center text-xs text-muted-foreground">{footer}</div>}
      </div>
    </main>
  )
}
