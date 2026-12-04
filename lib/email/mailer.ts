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

const REQUIRED = ["SMTP_HOST", "SMTP_FROM_EMAIL"] as const

export function missingSmtpSettings(env: Env = process.env): string[] {
  return REQUIRED.filter((k) => !env[k])
}

export function isSmtpConfigured(env: Env = process.env): boolean {
  return missingSmtpSettings(env).length === 0
}

export function getSmtpConfig(env: Env = process.env): SmtpConfig {
  const missing = missingSmtpSettings(env)
  if (missing.length) throw new Error(`SMTP is not configured (missing ${missing.join(", ")})`)
  const port = Number(env.SMTP_PORT || 587)
  return {
    host: env.SMTP_HOST!,
    port,
    // Port 465 is implicit TLS; 587/25 upgrade with STARTTLS.
    secure: env.SMTP_SECURE ? env.SMTP_SECURE === "true" : port === 465,
    user: env.SMTP_USER || undefined,
    password: env.SMTP_PASSWORD || undefined,
    fromName: env.SMTP_FROM_NAME || env.NEXT_PUBLIC_SITE_NAME || "SSL Monitor",
    fromEmail: env.SMTP_FROM_EMAIL!,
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
