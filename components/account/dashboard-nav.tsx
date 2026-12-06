"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { cn } from "@/lib/utils"

const ITEMS = [
  { href: "/dashboard", label: "Domains", match: (p: string) => p === "/dashboard" || p.startsWith("/dashboard/domains") },
  { href: "/dashboard/account", label: "Account", match: (p: string) => p.startsWith("/dashboard/account") },
  { href: "/ssl-generator", label: "Tools", match: () => false },
]

export function DashboardNav() {
  const pathname = usePathname()
  return (
    <nav aria-label="Dashboard" className="flex gap-1">
      {ITEMS.map(({ href, label, match }) => {
        const active = match(pathname)
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "rounded-lg px-3 py-1.5 text-sm transition-colors",
              active ? "bg-accent/10 font-medium text-accent" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            {label}
          </Link>
        )
      })}
    </nav>
  )
}
