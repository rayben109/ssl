import nodemailer from "nodemailer"

type Env = Record<string, string | undefined>

export interface EmailMessage {
  to: string
  subject: string
  html: string
  text: string
}

export type SendResult =
  | { ok: true; messageId: string; response: string }
  | { ok: false; error: string; permanent: boolean; responseCode?: number; response?: string }

export interface Mailer {
  send(message: EmailMessage): Promise<SendResult>
  /** Checks connectivity + credentials without sending anything. */
  verify(): Promise<void>
  close(): void
}

export interface SmtpConfig {
  host: string
  port: number
  secure: boolean
  user?: string
  password?: string
  fromName: string
  fromEmail: string
  /** On non-implicit-TLS ports, refuse to send unless STARTTLS succeeds (default true). */
  requireTls?: boolean
  /** Testing only: accept self-signed certificates on the SMTP server. */
  allowInsecureTls?: boolean
}

const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/

/**
 * Parse a combined sender: "alerts@example.com", "<alerts@example.com>" or
 * "Codeeit SSL <alerts@example.com>" (name may be quoted). Returns null if no
 * valid address is found.
 */
export function parseFromAddress(raw: string | undefined): { name?: string; email: string } | null {
  const value = raw?.trim()
  if (!value) return null
  const angled = value.match(/^(.*?)\s*<([^<>]+)>$/)
  if (angled) {
    const email = angled[2].trim()
    if (!EMAIL_RE.test(email)) return null
    const name = angled[1].trim().replace(/^"(.*)"$/, "$1").trim()
    return name ? { name, email } : { email }
  }
  return EMAIL_RE.test(value) ? { email: value } : null
}

/**
 * The sender address comes from SMTP_FROM_EMAIL, or from SMTP_FROM
 * (accepts "Name <address>"). SMTP_FROM_EMAIL / SMTP_FROM_NAME win if both are set.
 */
function resolveFrom(env: Env): { name?: string; email?: string } {
  const combined = parseFromAddress(env.SMTP_FROM)
  return {
    email: env.SMTP_FROM_EMAIL?.trim() || combined?.email,
    name: env.SMTP_FROM_NAME?.trim() || combined?.name,
  }
}

export function missingSmtpSettings(env: Env = process.env): string[] {
  const missing: string[] = []
  if (!env.SMTP_HOST) missing.push("SMTP_HOST")
  if (!resolveFrom(env).email) {
    missing.push(env.SMTP_FROM ? "SMTP_FROM_EMAIL (SMTP_FROM is not a valid address)" : "SMTP_FROM_EMAIL or SMTP_FROM")
  }
  return missing
}

export function isSmtpConfigured(env: Env = process.env): boolean {
  return missingSmtpSettings(env).length === 0
}

export function getSmtpConfig(env: Env = process.env): SmtpConfig {
  const missing = missingSmtpSettings(env)
  if (missing.length) throw new Error(`SMTP is not configured (missing ${missing.join(", ")})`)
  const port = Number(env.SMTP_PORT || 587)
  const from = resolveFrom(env)
  return {
    host: env.SMTP_HOST!,
    port,
    // Port 465 is implicit TLS; 587/25 upgrade with STARTTLS.
    secure: env.SMTP_SECURE ? env.SMTP_SECURE === "true" : port === 465,
    user: env.SMTP_USER || undefined,
    password: env.SMTP_PASSWORD || undefined,
    fromName: from.name || env.NEXT_PUBLIC_SITE_NAME || "SSL Monitor",
    fromEmail: from.email!,
    // Set SMTP_REQUIRE_TLS=false only for a trusted relay on a private network.
    requireTls: env.SMTP_REQUIRE_TLS !== "false",
  }
}

/**
 * Only a 5xx rejection of *this message* (recipient, sender or content) is
 * permanent. Connection, TLS and authentication problems are infrastructure /
 * configuration issues: retry them, because they succeed once fixed — even if
 * the server phrased the refusal with a 5xx code (e.g. "500 STARTTLS not supported").
 */
const INFRASTRUCTURE_ERRORS = new Set(["ECONNECTION", "ETIMEDOUT", "ESOCKET", "EDNS", "ETLS", "EAUTH", "ENOAUTH", "EPROTOCOL", "ECONFIG"])

export function isPermanentSmtpError(err: { responseCode?: number; code?: string }): boolean {
  if (err.code && INFRASTRUCTURE_ERRORS.has(err.code)) return false
  if (err.code === "EENVELOPE" && !err.responseCode) return true // e.g. no valid recipients
  return typeof err.responseCode === "number" && err.responseCode >= 500 && err.responseCode < 600
}

export function createSmtpMailer(config: SmtpConfig): Mailer {
  const transporter = nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    auth: config.user ? { user: config.user, pass: config.password } : undefined,
    requireTLS: !config.secure && config.requireTls !== false && !config.allowInsecureTls,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
    tls: config.allowInsecureTls ? { rejectUnauthorized: false } : undefined,
    pool: false,
  })
  const from = { name: config.fromName, address: config.fromEmail }

  return {
    async send(message) {
      try {
        const info = await transporter.sendMail({
          from,
          to: message.to,
          subject: message.subject,
          html: message.html,
          text: message.text,
        })
        // Only count it as delivered to us if the server accepted *this* recipient.
        const accepted = (info.accepted ?? []).map(String).map((a) => a.toLowerCase())
        const rejected = (info.rejected ?? []).map(String)
        if (!accepted.includes(message.to.toLowerCase()) || rejected.length) {
          return {
            ok: false,
            permanent: true,
            error: `SMTP server rejected recipient ${message.to}`,
            response: info.response,
          }
        }
        return { ok: true, messageId: info.messageId, response: info.response }
      } catch (err) {
        const e = err as Error & { responseCode?: number; code?: string; response?: string }
        return {
          ok: false,
          permanent: isPermanentSmtpError(e),
          error: e.code ? `${e.code}: ${e.message}` : e.message,
          responseCode: e.responseCode,
          response: e.response,
        }
      }
    },
    async verify() {
      await transporter.verify()
    },
    close() {
      transporter.close()
    },
  }
}

/** Mailer from env, or null when SMTP isn't configured. */
export function mailerFromEnv(): Mailer | null {
  return isSmtpConfigured() ? createSmtpMailer(getSmtpConfig()) : null
}
