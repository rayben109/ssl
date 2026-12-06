"use client"

import Link from "next/link"
import { motion } from "framer-motion"
import { ArrowRight } from "lucide-react"
import { Card, CardContent } from "@/components/ui/card"
import { guideIcons } from "@/components/ssl/guide-icons"
import { guides } from "@/lib/ssl/guides"

const container = {
  hidden: { opacity: 0 },
  show: {
    opacity: 1,
    transition: { staggerChildren: 0.08 },
  },
}

const item = {
  hidden: { opacity: 0, y: 20 },
  show: { opacity: 1, y: 0 },
}

export function InstallationGuides() {
  return (
    <section id="guides" className="relative py-24 sm:py-32">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5 }}
          className="mx-auto mb-12 max-w-2xl text-center"
        >
          <h2 className="text-balance text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
            Installation Guides
          </h2>
          <p className="mt-4 text-pretty text-lg text-muted-foreground">
            Step-by-step instructions for popular hosting panels and web servers
          </p>
        </motion.div>

        <motion.div
          variants={container}
          initial="hidden"
          whileInView="show"
          viewport={{ once: true }}
          className="mx-auto grid max-w-5xl gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          {guides.map((guide) => {
            const Icon = guideIcons[guide.icon]
            return (
              <motion.div key={guide.slug} variants={item}>
                <Link href={`/guides/${guide.slug}`} className="group block h-full rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                  <Card className="h-full border-border/50 bg-card/50 backdrop-blur-sm transition-all duration-300 group-hover:border-accent/30 group-hover:shadow-lg group-hover:shadow-accent/5">
                    <CardContent className="flex h-full flex-col gap-4 pt-6">
                      <div className="flex items-center gap-3">
                        <div className="flex size-10 items-center justify-center rounded-lg bg-accent/10 text-accent transition-colors group-hover:bg-accent/15">
                          <Icon className="size-5" aria-hidden="true" />
                        </div>
                        <h3 className="text-lg font-semibold text-foreground">{guide.name}</h3>
                      </div>
                      <p className="flex-1 text-sm leading-relaxed text-muted-foreground">{guide.summary}</p>
                      <span className="inline-flex items-center gap-1.5 text-sm font-medium text-accent">
                        Read the guide
                        <ArrowRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                      </span>
                    </CardContent>
                  </Card>
                </Link>
              </motion.div>
            )
          })}
        </motion.div>
      </div>
    </section>
  )
}
