import Image from "next/image"
import Link from "next/link"
import { LogOut } from "lucide-react"
import { AdminNav } from "@/components/admin/nav"
import { Button } from "@/components/ui/button"
import { requireAdmin } from "@/lib/admin/guard"
import { siteConfig } from "@/lib/site-config"
import { logout } from "../actions"

function Brand() {
  return (
    <Link href="/admin" className="flex items-center gap-2.5">
      <Image src={siteConfig.logo} alt="" width={28} height={28} className="rounded-full" />
      <span className="text-sm font-semibold text-foreground">
        {siteConfig.name} <span className="font-normal text-muted-foreground">Admin</span>
      </span>
    </Link>
  )
}

function SignOut() {
  return (
    <form action={logout}>
      <Button type="submit" variant="ghost" size="sm" className="w-full justify-start gap-3 px-3 text-muted-foreground">
        <LogOut className="size-4" aria-hidden="true" />
        Sign out
      </Button>
    </form>
  )
}

export default async function PanelLayout({ children }: { children: React.ReactNode }) {
  await requireAdmin()
  return (
    <div className="min-h-screen bg-background lg:flex">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-border bg-card/40 lg:flex lg:h-screen lg:sticky lg:top-0">
        <div className="flex h-16 items-center border-b border-border px-5">
          <Brand />
        </div>
        <div className="flex-1 overflow-y-auto p-3">
          <AdminNav />
        </div>
        <div className="border-t border-border p-3">
          <SignOut />
        </div>
      </aside>

      {/* Compact top bar below lg */}
      <header className="sticky top-0 z-20 border-b border-border bg-background/90 backdrop-blur lg:hidden">
        <div className="flex h-14 items-center justify-between px-4">
          <Brand />
          <form action={logout}>
            <Button type="submit" variant="ghost" size="sm" className="gap-2 text-muted-foreground">
              <LogOut className="size-4" aria-hidden="true" />
              <span className="sr-only sm:not-sr-only">Sign out</span>
            </Button>
          </form>
        </div>
        <div className="overflow-x-auto px-3 pb-2">
          <AdminNav orientation="horizontal" />
        </div>
      </header>

      <main className="min-w-0 flex-1">
        <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-10 lg:py-10">{children}</div>
      </main>
    </div>
  )
}
