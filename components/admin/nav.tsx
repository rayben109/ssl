"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { Activity, ExternalLink, Globe, LayoutDashboard, UserRound, Users } from "lucide-react"
import { cn } from "@/lib/utils"

const ITEMS = [
  { href: "/admin", label: "Overview", icon: LayoutDashboard, match: (p: string) => p === "/admin" },
  { href: "/admin/users", label: "Users", icon: Users, match: (p: string) => p.startsWith("/admin/users") },
  { href: "/admin/domains", label: "Domains", icon: Globe, match: (p: string) => p.startsWith("/admin/domains") },
  { href: "/admin/activity", label: "Activity", icon: Activity, match: (p: string) => p.startsWith("/admin/activity") },
]

export function AdminNav({ orientation = "vertical" }: { orientation?: "vertical" | "horizontal" }) {
  const pathname = usePathname()
  return (
    <nav aria-label="Admin" className={cn("flex gap-1", orientation === "vertical" ? "flex-col" : "flex-row")}>
      {ITEMS.map(({ href, label, icon: Icon, match }) => {
        const active = match(pathname)
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors",
              active ? "bg-accent/10 font-medium text-accent" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon className="size-4" aria-hidden="true" />
            {label}
          </Link>
        )
      })}
      <Link
        href="/ssl-generator"
        className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <ExternalLink className="size-4" aria-hidden="true" />
        Public site
      </Link>
      <Link
        href="/dashboard"
        className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <UserRound className="size-4" aria-hidden="true" />
        My dashboard
      </Link>
    </nav>
  )
}
