import { Boxes, Cloud, Globe, Layout, Server, Shield, type LucideIcon } from "lucide-react"
import type { Guide } from "@/lib/ssl/guides"

export const guideIcons: Record<Guide["icon"], LucideIcon> = {
  layout: Layout,
  globe: Globe,
  panel: Boxes,
  server: Server,
  shield: Shield,
  cloud: Cloud,
}
