"use client"

import { useState, useCallback, useEffect } from "react"
import { motion, AnimatePresence } from "framer-motion"
import {
  Shield,
  Globe,
  FileCheck,
  Download,
  ArrowRight,
  ArrowLeft,
  RotateCcw,
  Copy,
  Check,
  Loader2,
  Lock,
  FileText,
  Key,
  Award,
  AlertCircle,
  ClipboardCopy,
  XCircle,
  Link2,
  CalendarPlus,
  FileArchive,
  BellRing,
} from "lucide-react"
import Link from "next/link"
import { useAccount } from "@/hooks/use-account"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Badge } from "@/components/ui/badge"
import { Progress } from "@/components/ui/progress"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { toast } from "sonner"
import { copyToClipboard } from "@/lib/copy-to-clipboard"
import { isValidDomain, isValidEmail, normalizeDomain } from "@/lib/domain"

interface DnsRecord {
  name: string
  value: string
  identifier: string
}

interface OrderData {
  accountKey: string
  accountUrl: string
  orderUrl: string
  records: DnsRecord[]
  mode: "staging" | "production"
}

interface CertDetails {
  commonName: string
  issuer: string
  notBefore: string
  notAfter: string
}

interface GeneratedCerts {
  certificate: string
  privateKey: string
  caBundle: string
  fullChain: string
  details: CertDetails
}

interface VerifyResult {
  name: string
  found: boolean
  values: string[]
  error?: string
}

// Pending orders are saved locally so a refresh while waiting for DNS
// propagation doesn't throw the order away. Let's Encrypt orders live ~7 days.
const PENDING_KEY = "ssl-generator:pending-order"
const PENDING_TTL_MS = 7 * 24 * 60 * 60 * 1000

interface PendingOrder {
  domain: string
  email: string
  wildcard: boolean
  orderData: OrderData
  savedAt: number
}

function savePending(p: PendingOrder) {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(p))
  } catch {
    /* storage unavailable (private mode) — not fatal */
  }
}

function loadPending(): PendingOrder | null {
  try {
    const raw = localStorage.getItem(PENDING_KEY)
    if (!raw) return null
    const p = JSON.parse(raw) as PendingOrder
    if (!p?.orderData?.orderUrl || Date.now() - p.savedAt > PENDING_TTL_MS) {
      localStorage.removeItem(PENDING_KEY)
      return null
    }
    return p
  } catch {
    return null
  }
}

function clearPending() {
  try {
    localStorage.removeItem(PENDING_KEY)
  } catch {
    /* ignore */
  }
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Build an .ics calendar event reminding the user to renew before expiry. */
function buildRenewalIcs(domain: string, notAfter: string) {
  const expiry = new Date(notAfter)
  const remind = new Date(expiry.getTime() - 30 * 24 * 60 * 60 * 1000)
  const day = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, "")
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "")
  const next = new Date(remind.getTime() + 24 * 60 * 60 * 1000)
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//SSL Generator//Renewal Reminder//EN",
    "BEGIN:VEVENT",
    `UID:${domain}-${day(expiry)}@ssl-generator`,
    `DTSTAMP:${stamp}`,
    `DTSTART;VALUE=DATE:${day(remind)}`,
    `DTEND;VALUE=DATE:${day(next)}`,
    `SUMMARY:Renew SSL certificate for ${domain}`,
    `DESCRIPTION:The SSL certificate for ${domain} expires on ${expiry.toDateString()}. Generate a new one and install it before then.`,
    "BEGIN:VALARM",
    "TRIGGER:-PT0M",
    "ACTION:DISPLAY",
    `DESCRIPTION:Renew SSL certificate for ${domain}`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n")
}

const steps = [
  { id: 1, title: "Domain Info", icon: Globe },
  { id: 2, title: "DNS Verify", icon: FileCheck },
  { id: 3, title: "Issue", icon: Shield },
  { id: 4, title: "Install", icon: Download },
]

const generationSteps = [
  "Validating domain ownership",
  "Submitting challenge to Let's Encrypt",
  "Finalizing the order",
  "Downloading your certificate",
]

function StepIndicator({ currentStep }: { currentStep: number }) {
  return (
    <div className="flex items-center justify-center gap-2 sm:gap-3">
      {steps.map((step, index) => (
        <div key={step.id} className="flex items-center gap-2 sm:gap-3">
          <div className="flex flex-col items-center gap-1.5">
            <div
              className={`flex size-10 items-center justify-center rounded-full border-2 transition-all duration-300 ${
                currentStep > step.id
                  ? "border-accent bg-accent text-accent-foreground"
                  : currentStep === step.id
                  ? "border-accent bg-accent/10 text-accent"
                  : "border-border bg-card text-muted-foreground"
              }`}
            >
              {currentStep > step.id ? (
                <Check className="size-4" />
              ) : (
                <step.icon className="size-4" />
              )}
            </div>
            <span className="hidden text-xs text-muted-foreground sm:block">
              {step.title}
            </span>
          </div>
          {index < steps.length - 1 && (
            <div
              className={`h-px w-8 transition-colors sm:w-12 ${
                currentStep > step.id ? "bg-accent" : "bg-border"
              }`}
            />
          )}
        </div>
      ))}
    </div>
  )
}

function CertTextArea({
  label,
  value,
  onCopy,
  copyKey,
  copiedKey,
}: {
  label: string
  value: string
  onCopy: (text: string, key: string) => void
  copyKey: string
  copiedKey: string | null
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between">
        <Label className="text-sm font-medium">{label}</Label>
        <Button
          variant="outline"
          size="sm"
          className="gap-1.5 text-xs"
          onClick={() => onCopy(value, copyKey)}
        >
          {copiedKey === copyKey ? (
            <>
              <Check className="size-3 text-accent" />
              Copied
            </>
          ) : (
            <>
              <ClipboardCopy className="size-3" />
              Copy to Clipboard
            </>
          )}
        </Button>
      </div>
      <Textarea
        readOnly
        value={value}
        className="min-h-[180px] resize-y font-mono text-xs leading-relaxed"
        onClick={(e) => (e.target as HTMLTextAreaElement).select()}
      />
    </div>
  )
}

export function SSLGeneratorSection() {
  const [currentStep, setCurrentStep] = useState(1)
  const [domain, setDomain] = useState("")
  const [email, setEmail] = useState("")
  const [wildcard, setWildcard] = useState(false)
  const [staging, setStaging] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  const [isCreatingOrder, setIsCreatingOrder] = useState(false)
  const [isVerifying, setIsVerifying] = useState(false)
  const [isGenerating, setIsGenerating] = useState(false)
  const [generationStep, setGenerationStep] = useState(0)
  const [progress, setProgress] = useState(0)
  const [errors, setErrors] = useState<{ domain?: string; email?: string }>({})
  const [orderData, setOrderData] = useState<OrderData | null>(null)
  const [verifyResults, setVerifyResults] = useState<VerifyResult[] | null>(null)
  const [generatedCerts, setGeneratedCerts] = useState<GeneratedCerts | null>(null)
  const account = useAccount()

  // Resume an order that was in progress before a page refresh
  useEffect(() => {
    const pending = loadPending()
    if (!pending) {
      // Arriving from the dashboard: /ssl-generator?domain=example.com#generator
      const params = new URLSearchParams(window.location.search)
      const linked = normalizeDomain(params.get("domain") ?? "")
      if (linked && isValidDomain(linked)) setDomain(linked)
      return
    }
    setDomain(pending.domain)
    setEmail(pending.email)
    setWildcard(pending.wildcard)
    setStaging(pending.orderData.mode === "staging")
    setOrderData(pending.orderData)
    setCurrentStep(2)
    // Defer so the <Toaster /> (mounted after this component) is listening
    setTimeout(() => toast.info(`Resumed your pending order for ${pending.domain}`), 300)
  }, [])

  // Signed-in customers: default the Let's Encrypt contact to their account email.
  useEffect(() => {
    if (account?.signedIn) setEmail((e) => e || account.email)
  }, [account])

  const validateStep1 = useCallback(() => {
    const newErrors: { domain?: string; email?: string } = {}
    const cleanDomain = normalizeDomain(domain)

    if (!cleanDomain) {
      newErrors.domain = "Domain name is required"
    } else if (!isValidDomain(cleanDomain)) {
      newErrors.domain = "Please enter a valid domain name (e.g. example.com)"
    }

    if (!email) {
      newErrors.email = "Email address is required"
    } else if (!isValidEmail(email)) {
      newErrors.email = "Please enter a valid email address"
    }

    setErrors(newErrors)
    return Object.keys(newErrors).length === 0
  }, [domain, email])

  const handleCreateOrder = async () => {
    if (!validateStep1()) return
    const cleanDomain = normalizeDomain(domain)
    setDomain(cleanDomain)
    setIsCreatingOrder(true)
    try {
      const res = await fetch("/api/ssl/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: cleanDomain,
          email: email.trim(),
          wildcard,
          mode: staging ? "staging" : "production",
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Failed to create order")

      const newOrder: OrderData = {
        accountKey: data.accountKey,
        accountUrl: data.accountUrl,
        orderUrl: data.orderUrl,
        records: data.records,
        mode: data.mode,
      }
      setOrderData(newOrder)
      savePending({
        domain: data.domain || cleanDomain,
        email: email.trim(),
        wildcard,
        orderData: newOrder,
        savedAt: Date.now(),
      })
      setVerifyResults(null)
      toast.success("Order created — add the DNS records below")
      setCurrentStep(2)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to create order")
    } finally {
      setIsCreatingOrder(false)
    }
  }

  const handleReset = () => {
    clearPending()
    setCurrentStep(1)
    setDomain("")
    setEmail("")
    setWildcard(false)
    setStaging(false)
    setErrors({})
    setIsCreatingOrder(false)
    setIsVerifying(false)
    setIsGenerating(false)
    setGenerationStep(0)
    setProgress(0)
    setOrderData(null)
    setVerifyResults(null)
    setGeneratedCerts(null)
  }

  const handleCopy = async (text: string, key: string) => {
    const ok = await copyToClipboard(text)
    if (ok) {
      setCopied(key)
      toast.success("Copied to clipboard")
      setTimeout(() => setCopied(null), 2000)
    } else {
      toast.error("Copy failed — please select and copy manually")
    }
  }

  const handleVerify = async () => {
    if (!orderData) return
    setIsVerifying(true)
    try {
      const res = await fetch("/api/ssl/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ records: orderData.records }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Verification failed")

      setVerifyResults(data.results)
      if (data.verified) {
        toast.success("DNS records found — issuing your certificate")
        handleGenerate()
      } else {
        toast.error("DNS records not found yet. They may still be propagating.")
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Verification failed")
    } finally {
      setIsVerifying(false)
    }
  }

  const handleGenerate = async () => {
    if (!orderData) return
    setCurrentStep(3)
    setIsGenerating(true)
    setGenerationStep(0)
    setProgress(10)

    // Animate through the steps while the ACME request runs
    const timer = setInterval(() => {
      setGenerationStep((s) => (s < generationSteps.length - 1 ? s + 1 : s))
      setProgress((p) => (p < 90 ? p + 20 : p))
    }, 2500)

    try {
      const res = await fetch("/api/ssl/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain,
          wildcard,
          accountKey: orderData.accountKey,
          accountUrl: orderData.accountUrl,
          orderUrl: orderData.orderUrl,
          mode: orderData.mode,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || "Failed to issue certificate")

      clearInterval(timer)
      setGenerationStep(generationSteps.length - 1)
      setProgress(100)
      setGeneratedCerts({
        certificate: data.certificate,
        privateKey: data.privateKey,
        caBundle: data.caBundle,
        fullChain: data.fullChain,
        details: data.details,
      })
      clearPending()
      toast.success("Certificate issued successfully!")
      setTimeout(() => {
        setIsGenerating(false)
        setCurrentStep(4)
      }, 600)
    } catch (err) {
      clearInterval(timer)
      setIsGenerating(false)
      setCurrentStep(2)
      toast.error(
        err instanceof Error ? err.message : "Failed to issue certificate",
      )
    }
  }

  const certFiles = (certs: GeneratedCerts): Record<string, string> => ({
    "certificate.crt": certs.certificate,
    "private.key": certs.privateKey,
    "ca_bundle.crt": certs.caBundle,
    "fullchain.crt": certs.fullChain,
  })

  const handleDownload = (filename: string) => {
    if (!generatedCerts) return
    const content = certFiles(generatedCerts)[filename]
    if (!content) return
    downloadBlob(new Blob([content + "\n"], { type: "application/x-pem-file" }), filename)
    toast.success(`Downloaded ${filename}`)
  }

  const handleDownloadAll = async () => {
    if (!generatedCerts) return
    try {
      const { default: JSZip } = await import("jszip")
      const zip = new JSZip()
      for (const [name, content] of Object.entries(certFiles(generatedCerts))) {
        zip.file(name, content + "\n")
      }
      zip.file(
        "README.txt",
        [
          `SSL certificate for ${generatedCerts.details.commonName}`,
          `Issued by: ${generatedCerts.details.issuer}`,
          `Valid until: ${generatedCerts.details.notAfter}`,
          "",
          "certificate.crt  - your certificate (cPanel/Plesk 'Certificate' field)",
          "private.key      - your private key. Keep it secret, never share it.",
          "ca_bundle.crt    - intermediate certificate(s) ('CA Bundle' field)",
          "fullchain.crt    - certificate + CA bundle (Nginx ssl_certificate, Caddy, etc.)",
          "",
        ].join("\n"),
      )
      const blob = await zip.generateAsync({ type: "blob" })
      const safeName = generatedCerts.details.commonName.replace(/^\*\./, "wildcard.").replace(/[^a-z0-9.-]/gi, "_")
      downloadBlob(blob, `${safeName}-ssl.zip`)
      toast.success("Downloaded all files as ZIP")
    } catch {
      toast.error("Could not build ZIP — download the files individually")
    }
  }

  const handleRenewalReminder = () => {
    if (!generatedCerts) return
    const ics = buildRenewalIcs(generatedCerts.details.commonName, generatedCerts.details.notAfter)
    downloadBlob(new Blob([ics], { type: "text/calendar" }), "ssl-renewal-reminder.ics")
    toast.success("Reminder saved — open the file to add it to your calendar")
  }

  const formatDate = (iso: string) => {
    try {
      return new Date(iso).toLocaleDateString(undefined, {
        year: "numeric",
        month: "short",
        day: "numeric",
      })
    } catch {
      return iso
    }
  }

  return (
    <section id="generator" className="relative py-24 sm:py-32">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute left-0 top-1/4 h-[400px] w-[400px] rounded-full bg-accent/3 blur-3xl" />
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
            SSL Certificate Generator
          </h2>
          <p className="mt-4 text-pretty text-lg text-muted-foreground">
            Issue a free, browser-trusted SSL certificate from Let&apos;s Encrypt
          </p>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5, delay: 0.1 }}
        >
          <Card className="border-border/50 bg-card/80 backdrop-blur-sm">
            <CardHeader className="border-b border-border/50 pb-6">
              <StepIndicator currentStep={currentStep} />
            </CardHeader>
            <CardContent className="pt-8">
              <AnimatePresence mode="wait">
                {/* STEP 1 */}
                {currentStep === 1 && (
                  <motion.div
                    key="step1"
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                    transition={{ duration: 0.3 }}
                    className="flex flex-col gap-6"
                  >
                    <div>
                      <CardTitle className="text-xl">Domain Information</CardTitle>
                      <CardDescription className="mt-1">
                        Enter the domain you want to secure with a real SSL certificate
                      </CardDescription>
                    </div>
                    <div className="flex flex-col gap-4">
                      <div className="flex flex-col gap-2">
                        <Label htmlFor="domain">Domain Name</Label>
                        <Input
                          id="domain"
                          placeholder="example.com"
                          value={domain}
                          onChange={(e) => {
                            setDomain(e.target.value.trim().toLowerCase())
                            if (errors.domain) setErrors((prev) => ({ ...prev, domain: undefined }))
                          }}
                          className={errors.domain ? "border-destructive" : ""}
                        />
                        {errors.domain && (
                          <p className="flex items-center gap-1 text-sm text-destructive">
                            <AlertCircle className="size-3.5" />
                            {errors.domain}
                          </p>
                        )}
                      </div>
                      <div className="flex flex-col gap-2">
                        <Label htmlFor="email">Email Address</Label>
                        <Input
                          id="email"
                          type="email"
                          placeholder="admin@example.com"
                          value={email}
                          onChange={(e) => {
                            setEmail(e.target.value)
                            if (errors.email) setErrors((prev) => ({ ...prev, email: undefined }))
                          }}
                          className={errors.email ? "border-destructive" : ""}
                        />
                        {errors.email && (
                          <p className="flex items-center gap-1 text-sm text-destructive">
                            <AlertCircle className="size-3.5" />
                            {errors.email}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center justify-between rounded-lg border border-border/50 bg-secondary/50 p-4">
                        <div className="flex flex-col gap-0.5">
                          <Label htmlFor="wildcard" className="font-medium">
                            Wildcard SSL
                          </Label>
                          <span className="text-xs text-muted-foreground">
                            Secure all subdomains (*.{normalizeDomain(domain, { stripWww: true }) || "example.com"})
                          </span>
                        </div>
                        <Switch id="wildcard" checked={wildcard} onCheckedChange={setWildcard} />
                      </div>
                      <div className="flex items-center justify-between rounded-lg border border-border/50 bg-secondary/50 p-4">
                        <div className="flex flex-col gap-0.5">
                          <Label htmlFor="staging" className="font-medium">
                            Staging / Test mode
                          </Label>
                          <span className="text-xs text-muted-foreground">
                            Use Let&apos;s Encrypt staging to test without hitting rate limits (not trusted by browsers)
                          </span>
                        </div>
                        <Switch id="staging" checked={staging} onCheckedChange={setStaging} />
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <Button onClick={handleCreateOrder} disabled={isCreatingOrder} className="gap-2">
                        {isCreatingOrder ? (
                          <>
                            <Loader2 className="size-4 animate-spin" />
                            Creating order...
                          </>
                        ) : (
                          <>
                            Continue
                            <ArrowRight className="size-4" />
                          </>
                        )}
                      </Button>
                      <Button variant="outline" onClick={handleReset} className="gap-2">
                        <RotateCcw className="size-4" />
                        Reset
                      </Button>
                    </div>
                  </motion.div>
                )}

                {/* STEP 2 */}
                {currentStep === 2 && orderData && (
                  <motion.div
                    key="step2"
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                    transition={{ duration: 0.3 }}
                    className="flex flex-col gap-6"
                  >
                    <div>
                      <CardTitle className="text-xl">DNS TXT Verification</CardTitle>
                      <CardDescription className="mt-1">
                        Add {orderData.records.length > 1 ? "these DNS TXT records" : "this DNS TXT record"} at your
                        domain registrar to prove ownership
                      </CardDescription>
                    </div>
                    <div className="flex flex-col gap-4">
                      {orderData.records.map((rec, i) => {
                        const result = verifyResults?.find((r) => r.name === rec.name && r.values.includes(rec.value))
                          ?? verifyResults?.[i]
                        return (
                          <div
                            key={`${rec.name}-${i}`}
                            className="rounded-lg border border-border/50 bg-secondary/30 p-4"
                          >
                            <div className="flex flex-col gap-3">
                              <div className="flex items-center justify-between">
                                <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                                  Record {orderData.records.length > 1 ? i + 1 : ""} · Type TXT
                                </span>
                                {verifyResults && (
                                  <Badge
                                    variant="outline"
                                    className={`gap-1 text-xs ${
                                      result?.found
                                        ? "border-accent/40 text-accent"
                                        : "border-destructive/40 text-destructive"
                                    }`}
                                  >
                                    {result?.found ? (
                                      <>
                                        <Check className="size-3" /> Found
                                      </>
                                    ) : (
                                      <>
                                        <XCircle className="size-3" /> Not found
                                      </>
                                    )}
                                  </Badge>
                                )}
                              </div>
                              <div className="flex flex-col gap-1.5">
                                <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                                  Host / Name
                                </span>
                                <div className="flex items-center gap-2">
                                  <code className="flex-1 truncate rounded-md bg-card px-3 py-2 font-mono text-sm text-foreground">
                                    {rec.name}
                                  </code>
                                  <Button
                                    variant="outline"
                                    size="icon"
                                    onClick={() => handleCopy(rec.name, `host-${i}`)}
                                  >
                                    {copied === `host-${i}` ? (
                                      <Check className="size-4 text-accent" />
                                    ) : (
                                      <Copy className="size-4" />
                                    )}
                                  </Button>
                                </div>
                              </div>
                              <div className="flex flex-col gap-1.5">
                                <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                                  TXT Value
                                </span>
                                <div className="flex items-center gap-2">
                                  <code className="flex-1 truncate rounded-md bg-card px-3 py-2 font-mono text-sm text-foreground">
                                    {rec.value}
                                  </code>
                                  <Button
                                    variant="outline"
                                    size="icon"
                                    onClick={() => handleCopy(rec.value, `value-${i}`)}
                                  >
                                    {copied === `value-${i}` ? (
                                      <Check className="size-4 text-accent" />
                                    ) : (
                                      <Copy className="size-4" />
                                    )}
                                  </Button>
                                </div>
                              </div>
                            </div>
                          </div>
                        )
                      })}
                      <div className="rounded-lg border border-accent/20 bg-accent/5 p-4">
                        <p className="text-sm text-muted-foreground">
                          <strong className="text-foreground">Instructions:</strong> Log into your DNS provider, add the
                          TXT record(s) above, then click Verify. DNS propagation can take a few minutes. Keep the
                          record in place until the certificate is issued.
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <Button onClick={handleVerify} disabled={isVerifying} className="gap-2">
                        {isVerifying ? (
                          <>
                            <Loader2 className="size-4 animate-spin" />
                            Verifying...
                          </>
                        ) : (
                          <>
                            <Check className="size-4" />
                            Verify &amp; Issue
                          </>
                        )}
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => setCurrentStep(1)}
                        className="gap-2"
                      >
                        <ArrowLeft className="size-4" />
                        Back
                      </Button>
                    </div>
                  </motion.div>
                )}

                {/* STEP 3 */}
                {currentStep === 3 && isGenerating && (
                  <motion.div
                    key="step3"
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                    transition={{ duration: 0.3 }}
                    className="flex flex-col items-center gap-8 py-8"
                  >
                    <motion.div
                      animate={{ rotate: 360 }}
                      transition={{ duration: 3, repeat: Infinity, ease: "linear" }}
                      className="flex size-20 items-center justify-center rounded-full border-2 border-accent/20 bg-accent/10"
                    >
                      <Lock className="size-8 text-accent" />
                    </motion.div>
                    <div className="w-full max-w-md text-center">
                      <h3 className="text-lg font-semibold text-foreground">
                        Issuing SSL Certificate
                      </h3>
                      <p className="mt-1 text-sm text-muted-foreground">
                        Let&apos;s Encrypt is validating your domain and signing the certificate
                      </p>
                    </div>
                    <div className="w-full max-w-md">
                      <Progress value={progress} className="h-2" />
                    </div>
                    <div className="flex w-full max-w-md flex-col gap-3">
                      {generationSteps.map((step, index) => (
                        <div
                          key={step}
                          className={`flex items-center gap-3 rounded-lg border p-3 transition-all ${
                            index < generationStep
                              ? "border-accent/30 bg-accent/5"
                              : index === generationStep
                              ? "border-accent/50 bg-accent/10"
                              : "border-border/50 bg-card/50"
                          }`}
                        >
                          {index < generationStep ? (
                            <Check className="size-4 text-accent" />
                          ) : index === generationStep ? (
                            <Loader2 className="size-4 animate-spin text-accent" />
                          ) : (
                            <div className="size-4 rounded-full border border-border" />
                          )}
                          <span
                            className={`text-sm ${
                              index <= generationStep
                                ? "text-foreground"
                                : "text-muted-foreground"
                            }`}
                          >
                            {step}
                          </span>
                        </div>
                      ))}
                    </div>
                  </motion.div>
                )}

                {/* STEP 4 */}
                {currentStep === 4 && generatedCerts && (
                  <motion.div
                    key="step4"
                    initial={{ opacity: 0, x: 20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: -20 }}
                    transition={{ duration: 0.3 }}
                    className="flex flex-col gap-6"
                  >
                    <div className="text-center">
                      <motion.div
                        initial={{ scale: 0 }}
                        animate={{ scale: 1 }}
                        transition={{ type: "spring", delay: 0.1 }}
                        className="mx-auto mb-4 flex size-16 items-center justify-center rounded-full bg-accent/10"
                      >
                        <Shield className="size-8 text-accent" />
                      </motion.div>
                      <CardTitle className="text-xl">SSL Certificate Issued</CardTitle>
                      <CardDescription className="mt-1">
                        Your certificate for{" "}
                        <span className="font-mono font-medium text-foreground">
                          {generatedCerts.details.commonName}
                        </span>{" "}
                        is ready to install
                      </CardDescription>
                      {orderData?.mode === "staging" && (
                        <Badge variant="outline" className="mt-3 border-destructive/40 text-destructive">
                          Staging certificate — not trusted by browsers
                        </Badge>
                      )}
                    </div>

                    {/* Tabs: Copy & Paste / Download Files */}
                    <Tabs defaultValue="copy" className="w-full">
                      <TabsList className="grid w-full grid-cols-2">
                        <TabsTrigger value="copy" className="gap-2">
                          <ClipboardCopy className="size-3.5" />
                          Copy &amp; Paste
                        </TabsTrigger>
                        <TabsTrigger value="download" className="gap-2">
                          <Download className="size-3.5" />
                          Download Files
                        </TabsTrigger>
                      </TabsList>

                      {/* COPY & PASTE TAB */}
                      <TabsContent value="copy" className="mt-4 flex flex-col gap-5">
                        <div className="rounded-lg border border-accent/20 bg-accent/5 p-4">
                          <p className="text-sm text-muted-foreground">
                            <strong className="text-foreground">How to use:</strong> Copy each field below and paste it
                            into the matching box in your hosting panel&apos;s SSL installer (cPanel, Hostinger, Plesk,
                            etc.).
                          </p>
                        </div>

                        <CertTextArea
                          label="Certificate (CRT) — paste into 'Certificate' field"
                          value={generatedCerts.certificate}
                          onCopy={handleCopy}
                          copyKey="cert"
                          copiedKey={copied}
                        />

                        <CertTextArea
                          label="Private Key (KEY) — paste into 'Private Key' field"
                          value={generatedCerts.privateKey}
                          onCopy={handleCopy}
                          copyKey="key"
                          copiedKey={copied}
                        />

                        <CertTextArea
                          label="CA Bundle — paste into 'CA Bundle / Intermediate' field"
                          value={generatedCerts.caBundle}
                          onCopy={handleCopy}
                          copyKey="ca"
                          copiedKey={copied}
                        />

                        <div className="rounded-lg border border-border/50 bg-secondary/30 p-4">
                          <h4 className="mb-2 text-sm font-semibold text-foreground">
                            Quick Guide for Popular Hosts
                          </h4>
                          <ul className="flex flex-col gap-1.5 text-sm text-muted-foreground">
                            <li>
                              <strong className="text-foreground">cPanel:</strong> SSL/TLS
                              {" > "}Manage SSL Sites {" > "} paste Certificate, Private Key, and CA Bundle.
                            </li>
                            <li>
                              <strong className="text-foreground">Hostinger:</strong> Security {" > "} SSL {" > "} Custom
                              SSL {" > "} paste the three fields.
                            </li>
                            <li>
                              <strong className="text-foreground">Plesk:</strong> Websites {" > "} SSL/TLS Certificates
                              {" > "} Add Certificate and paste.
                            </li>
                            <li>
                              <strong className="text-foreground">Cloudflare:</strong> install on your server first, then
                              set SSL/TLS {" > "} Overview to Full (strict).
                            </li>
                          </ul>
                          <a
                            href="/ssl-generator#guides"
                            className="mt-3 inline-block text-sm font-medium text-accent hover:underline"
                          >
                            Full step-by-step guides, including Apache and Nginx →
                          </a>
                        </div>
                      </TabsContent>

                      {/* DOWNLOAD FILES TAB */}
                      <TabsContent value="download" className="mt-4 flex flex-col gap-4">
                        <div className="grid gap-3 sm:grid-cols-2">
                          {[
                            { icon: FileText, file: "certificate.crt", desc: "SSL Certificate" },
                            { icon: Key, file: "private.key", desc: "Private Key" },
                            { icon: Award, file: "ca_bundle.crt", desc: "CA Bundle" },
                            { icon: Link2, file: "fullchain.crt", desc: "Cert + CA Bundle (Nginx, Caddy)" },
                          ].map((item) => (
                            <button
                              key={item.file}
                              onClick={() => handleDownload(item.file)}
                              className="group flex flex-col items-center gap-3 rounded-xl border border-border/50 bg-secondary/30 p-5 transition-all hover:border-accent/30 hover:bg-accent/5"
                            >
                              <div className="flex size-12 items-center justify-center rounded-lg bg-accent/10 text-accent transition-colors group-hover:bg-accent/15">
                                <item.icon className="size-5" />
                              </div>
                              <div className="text-center">
                                <p className="font-mono text-sm font-medium text-foreground">
                                  {item.file}
                                </p>
                                <p className="mt-0.5 text-xs text-muted-foreground">
                                  {item.desc}
                                </p>
                              </div>
                              <Badge variant="outline" className="gap-1 text-xs">
                                <Download className="size-3" />
                                Download
                              </Badge>
                            </button>
                          ))}
                        </div>

                        <Button
                          onClick={handleDownloadAll}
                          className="w-full gap-2"
                          variant="outline"
                        >
                          <FileArchive className="size-4" />
                          Download All (ZIP)
                        </Button>
                      </TabsContent>
                    </Tabs>

                    {/* Certificate Details */}
                    <div className="rounded-lg border border-border/50 bg-secondary/30 p-4">
                      <h4 className="mb-3 text-sm font-semibold text-foreground">
                        Certificate Details
                      </h4>
                      <div className="grid gap-2 text-sm sm:grid-cols-2">
                        <div className="flex justify-between gap-2">
                          <span className="text-muted-foreground">Common Name</span>
                          <span className="font-mono font-medium text-foreground">
                            {generatedCerts.details.commonName}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-muted-foreground">Issuer</span>
                          <span className="font-medium text-foreground">
                            {generatedCerts.details.issuer}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-muted-foreground">Valid From</span>
                          <span className="font-medium text-foreground">
                            {formatDate(generatedCerts.details.notBefore)}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-muted-foreground">Expires</span>
                          <span className="font-medium text-foreground">
                            {formatDate(generatedCerts.details.notAfter)}
                          </span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-muted-foreground">Signature</span>
                          <span className="font-medium text-foreground">SHA-256 / RSA</span>
                        </div>
                        <div className="flex justify-between gap-2">
                          <span className="text-muted-foreground">Type</span>
                          <span className="font-medium text-foreground">
                            {wildcard ? "Wildcard (DV)" : "Single Domain (DV)"}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="rounded-lg border border-accent/20 bg-accent/5 p-4 text-sm text-muted-foreground">
                      <strong className="text-foreground">Remember to renew:</strong> Let&apos;s Encrypt certificates
                      are valid for 90 days. This certificate expires on{" "}
                      <span className="font-medium text-foreground">{formatDate(generatedCerts.details.notAfter)}</span>.
                    </div>

                    {orderData?.mode !== "staging" && (
                      <div className="flex flex-col gap-3 rounded-lg border border-border/60 bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
                        <div className="flex items-start gap-3">
                          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent/10">
                            <BellRing className="size-4 text-accent" />
                          </span>
                          <div className="text-sm">
                            <p className="font-medium text-foreground">Get an email before it expires</p>
                            <p className="text-muted-foreground">
                              {account?.signedIn
                                ? "Add this domain to your dashboard and we'll check it daily."
                                : "Sign in with your email (no password) and we'll check it daily for free."}
                            </p>
                          </div>
                        </div>
                        <Button asChild className="shrink-0 gap-2">
                          <Link
                            href={
                              account?.signedIn
                                ? `/dashboard?add=${encodeURIComponent(normalizeDomain(domain))}`
                                : `/login?next=${encodeURIComponent(`/dashboard?add=${normalizeDomain(domain)}`)}`
                            }
                          >
                            {account?.signedIn ? "Monitor in dashboard" : "Monitor for free"}
                            <ArrowRight className="size-4" />
                          </Link>
                        </Button>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-center gap-3">
                      <Button variant="outline" onClick={handleRenewalReminder} className="gap-2">
                        <CalendarPlus className="size-4" />
                        Add Renewal Reminder
                      </Button>
                      <Button variant="outline" onClick={handleReset} className="gap-2">
                        <RotateCcw className="size-4" />
                        Generate Another
                      </Button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </CardContent>
          </Card>
        </motion.div>
      </div>
    </section>
  )
}
