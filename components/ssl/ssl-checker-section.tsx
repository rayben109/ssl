"use client"

import { useEffect, useRef, useState } from "react"
import { motion } from "framer-motion"
import {
  Search,
  Shield,
  Calendar,
  Lock,
  Award,
  Clock,
  Loader2,
  CheckCircle,
  XCircle,
  AlertTriangle,
  Fingerprint,
  FileCode,
  KeyRound,
  Server,
  Globe,
  CalendarCheck,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { toast } from "sonner"
import { normalizeDomain } from "@/lib/domain"

interface SSLData {
  status: "valid" | "expired" | "invalid"
  issuer: string
  subject: string
  validFrom: string
  expiryDate: string
  daysRemaining: number
  tlsVersion: string
  grade: string
  serialNumber: string
  signatureAlgorithm: string
  keyInfo: string
  hostnameMatch: boolean
  ipAddress: string
  subjectAlternativeNames: string[]
  warnings: string[]
  error?: string
}

interface APIResponse {
  success: boolean
  domain: string
  ssl: SSLData
  checkedAt: string
}

export function SSLCheckerSection() {
  const [checkerDomain, setCheckerDomain] = useState("")
  const [isChecking, setIsChecking] = useState(false)
  const [result, setResult] = useState<{ domain: string; ssl: SSLData } | null>(null)

  // Clean domain input before submitting ("https://www.example.com/x" -> "www.example.com")
  const sanitizeDomain = (rawInput: string) => normalizeDomain(rawInput)
  const autoChecked = useRef(false)

  const handleCheck = async (e?: React.FormEvent, override?: string) => {
    if (e) e.preventDefault()

    const cleanDomain = sanitizeDomain(override ?? checkerDomain)

    if (!cleanDomain) {
      toast.error("Please enter a domain name")
      return
    }

    setIsChecking(true)
    setResult(null)

    try {
      const response = await fetch("/api/ssl/checker", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain: cleanDomain }),
      })

      const data: APIResponse = await response.json()

      if (!response.ok || !data.success) {
        toast.error((data as unknown as { error?: string }).error || "Failed to check SSL status")
        return
      }

      setResult({ domain: data.domain, ssl: data.ssl })
      toast.success("SSL check complete")

      // Make the result shareable: /ssl-generator?check=example.com#checker
      const url = new URL(window.location.href)
      url.searchParams.set("check", data.domain)
      url.hash = "checker"
      window.history.replaceState(null, "", url)
    } catch (error) {
      toast.error("Network error. Could not connect to API server.")
    } finally {
      setIsChecking(false)
    }
  }

  // Run a check automatically when the page is opened with ?check=domain
  useEffect(() => {
    if (autoChecked.current) return
    autoChecked.current = true
    const fromUrl = new URLSearchParams(window.location.search).get("check")
    if (fromUrl) {
      setCheckerDomain(fromUrl)
      handleCheck(undefined, fromUrl)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const getStatusStyles = (status: SSLData["status"]) => {
    switch (status) {
      case "valid":
        return {
          text: "text-emerald-500",
          border: "border-emerald-500/20",
          bg: "bg-emerald-500/5",
          badge: "bg-emerald-500 text-white hover:bg-emerald-600",
          icon: CheckCircle,
        }
      case "expired":
        return {
          text: "text-destructive",
          border: "border-destructive/20",
          bg: "bg-destructive/5",
          badge: "bg-destructive text-destructive-foreground",
          icon: XCircle,
        }
      default:
        return {
          text: "text-amber-500",
          border: "border-amber-500/20",
          bg: "bg-amber-500/5",
          badge: "bg-amber-500 text-white",
          icon: AlertTriangle,
        }
    }
  }

  return (
    <section id="checker" className="relative py-24 sm:py-32">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute right-0 top-1/3 h-[400px] w-[400px] rounded-full bg-accent/3 blur-3xl" />
      </div>

      <div className="relative mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5 }}
          className="mb-12 text-center"
        >
          <h2 className="text-balance text-3xl font-bold tracking-tight text-foreground sm:text-4xl">
            SSL Checker
          </h2>
          <p className="mt-4 text-pretty text-lg text-muted-foreground">
            Verify the SSL status of any domain instantly
          </p>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5, delay: 0.1 }}
        >
          <Card className="border-border/50 bg-card/80 backdrop-blur-sm">
            <CardContent className="flex flex-col gap-6 pt-6">
              <form onSubmit={handleCheck} className="flex gap-3">
                <Input
                  placeholder="Enter domain (e.g. example.com)"
                  value={checkerDomain}
                  onChange={(e) => setCheckerDomain(e.target.value)}
                  disabled={isChecking}
                  className="flex-1"
                />
                <Button type="submit" disabled={isChecking} className="gap-2">
                  {isChecking ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Search className="size-4" />
                  )}
                  Check
                </Button>
              </form>

              {isChecking && (
                <div className="flex flex-col items-center gap-4 py-8">
                  <Loader2 className="size-8 animate-spin text-accent" />
                  <p className="text-sm text-muted-foreground">
                    Checking SSL certificate for{" "}
                    <span className="font-semibold text-foreground">
                      {sanitizeDomain(checkerDomain)}
                    </span>
                    ...
                  </p>
                </div>
              )}

              {result && !isChecking && (() => {
                const styles = getStatusStyles(result.ssl.status)
                const StatusIcon = styles.icon

                return (
                  <motion.div
                    initial={{ opacity: 0, y: 10 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="flex flex-col gap-4"
                  >
                    <div
                      className={`flex items-center justify-between rounded-lg border ${styles.border} ${styles.bg} p-4`}
                    >
                      <div className="flex items-center gap-3">
                        <StatusIcon className={`size-6 ${styles.text}`} />
                        <div>
                          <p className="font-semibold text-foreground">{result.domain}</p>
                          <p className="text-sm text-muted-foreground">
                            {result.ssl.error ? result.ssl.error : "SSL Certificate Status"}
                          </p>
                        </div>
                      </div>
                      <Badge className={styles.badge}>
                        {result.ssl.status.toUpperCase()}
                      </Badge>
                    </div>

                    {result.ssl.warnings?.length > 0 && (
                      <div className="flex flex-col gap-1.5 rounded-lg border border-amber-500/20 bg-amber-500/5 p-4">
                        {result.ssl.warnings.map((w) => (
                          <p key={w} className="flex items-start gap-2 text-sm text-foreground">
                            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-500" />
                            {w}
                          </p>
                        ))}
                      </div>
                    )}

                    <div className="grid gap-3 sm:grid-cols-2">
                      {[
                        { icon: Shield, label: "Security Grade", value: result.ssl.grade },
                        { icon: Clock, label: "Days Remaining", value: `${result.ssl.daysRemaining} days` },
                        { icon: CalendarCheck, label: "Valid From", value: result.ssl.validFrom },
                        { icon: Calendar, label: "Expiry Date", value: result.ssl.expiryDate },
                        { icon: Award, label: "Issuer", value: result.ssl.issuer },
                        { icon: Lock, label: "TLS Version", value: result.ssl.tlsVersion },
                        {
                          icon: Globe,
                          label: "Hostname Match",
                          value: result.ssl.hostnameMatch ? "Yes" : "No — certificate is for another name",
                        },
                        { icon: KeyRound, label: "Public Key", value: result.ssl.keyInfo },
                        {
                          icon: FileCode,
                          label: "Signature Algorithm",
                          value: result.ssl.signatureAlgorithm,
                        },
                        { icon: Server, label: "Server IP", value: result.ssl.ipAddress },
                        {
                          icon: Fingerprint,
                          label: "Serial Number",
                          value: result.ssl.serialNumber,
                        },
                        {
                          icon: CheckCircle,
                          label: "SAN Domains",
                          value: `${result.ssl.subjectAlternativeNames.length} domain(s)`,
                        },
                      ].map((item) => (
                        <div
                          key={item.label}
                          className="flex items-center gap-3 rounded-lg border border-border/50 bg-secondary/30 p-3"
                        >
                          <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-accent/10 text-accent">
                            <item.icon className="size-4" />
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs text-muted-foreground">{item.label}</p>
                            <p className="truncate text-sm font-medium text-foreground" title={item.value}>
                              {item.value}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>

                    {result.ssl.subjectAlternativeNames.length > 0 && (
                      <div className="rounded-lg border border-border/50 bg-secondary/30 p-4">
                        <p className="mb-2 text-xs text-muted-foreground">Names covered by this certificate</p>
                        <div className="flex flex-wrap gap-1.5">
                          {result.ssl.subjectAlternativeNames.map((san) => (
                            <Badge key={san} variant="outline" className="font-mono text-xs">
                              {san}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    )}
                  </motion.div>
                )
              })()}
            </CardContent>
          </Card>
        </motion.div>
      </div>
    </section>
  )
}