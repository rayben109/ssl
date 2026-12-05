import type { Metadata } from "next"
import { siteConfig } from "@/lib/site-config"

export const metadata: Metadata = {
  title: { default: `Admin · ${siteConfig.name}`, template: `%s · ${siteConfig.name} Admin` },
  robots: { index: false, follow: false },
}

export const dynamic = "force-dynamic"

export default function AdminRootLayout({ children }: { children: React.ReactNode }) {
  return children
}
