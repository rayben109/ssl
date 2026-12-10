import Image from "next/image"
import Link from "next/link"
import { LogOut } from "lucide-react"
import { DashboardNav } from "@/components/account/dashboard-nav"
import { Button } from "@/components/ui/button"
import { isAdminEmail } from "@/lib/accounts/admin"
import { requireUser } from "@/lib/accounts/request"
import { siteConfig } from "@/lib/site-config"
import { signOut } from "./actions"

export const metadata = {
  title: { default: `Dashboard · ${siteConfig.name}`, template: `%s · ${siteConfig.name}` },
  robots: { index: false },
}
export const dynamic = "force-dynamic"

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser("/dashboard")
  return (
    <div className="min-h-screen bg-background">
      <header className="sticky top-0 z-20 border-b border-border bg-background/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-4 sm:px-6">
          <Link href="/dashboard" className="flex shrink-0 items-center gap-2.5">
            <Image src={siteConfig.logo} alt="" width={28} height={28} className="rounded-full" />
            <span className="hidden text-sm font-semibold text-foreground sm:inline">{siteConfig.name}</span>
          </Link>
          <DashboardNav isAdmin={isAdminEmail(user.email)} />
          <div className="ml-auto flex min-w-0 items-center gap-2">
            <span className="hidden truncate text-sm text-muted-foreground md:inline" title={user.email}>
              {user.email}
            </span>
            <form action={signOut}>
              <Button type="submit" variant="ghost" size="sm" className="gap-2 text-muted-foreground">
                <LogOut className="size-4" aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">Sign out</span>
              </Button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:py-10">{children}</main>
    </div>
  )
}
