import type { MetadataRoute } from "next"
import { guides } from "@/lib/ssl/guides"
import { siteConfig } from "@/lib/site-config"

/** Public, indexable pages only. "/" redirects to /ssl-generator, so it's left out. */
export default function sitemap(): MetadataRoute.Sitemap {
  const url = (path: string) => `${siteConfig.url}${path}`
  return [
    { url: url("/ssl-generator"), changeFrequency: "weekly", priority: 1 },
    ...guides.map((g) => ({ url: url(`/guides/${g.slug}`), changeFrequency: "monthly" as const, priority: 0.8 })),
    { url: url("/privacy"), changeFrequency: "yearly", priority: 0.3 },
    { url: url("/terms"), changeFrequency: "yearly", priority: 0.3 },
  ]
}
