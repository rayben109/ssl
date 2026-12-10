"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { cn } from "@/lib/utils"

const ITEMS = [
  { href: "/dashboard", label: "Domains", match: (p: string) => p === "/dashboard" || p.startsWith("/dashboard/domains") },
  { href: "/dashboard/account", label: "Account", match: (p: string) => p.startsWith("/dashboard/account") },
  { href: "/ssl-generator#generator", label: "Generate SSL", match: () => false },
  { href: "/ssl-generator#checker", label: "SSL Checker", match: () => false },
]

const ADMIN = { href: "/admin", label: "Admin", match: () => false }

export function DashboardNav({ isAdmin = false }: { isAdmin?: boolean }) {
  const pathname = usePathname()
  const items = isAdmin ? [...ITEMS, ADMIN] : ITEMS
  return (
    <nav aria-label="Dashboard" className="-mx-1 flex min-w-0 gap-1 overflow-x-auto px-1">
      {items.map(({ href, label, match }) => {
        const active = match(pathname)
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm transition-colors",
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
