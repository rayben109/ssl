import type { Severity } from "@/lib/db/schema"
import { siteConfig } from "@/lib/site-config"
import type { EmailMessage } from "./mailer"

export interface ExpiryEmailData {
  hostname: string
  port?: number
  issuer: string | null
  validTo: Date
  daysRemaining: number
  thresholdDays: number
  severity: Severity
}

const SEVERITY_STYLE: Record<Severity, { label: string; color: string; bg: string }> = {
  info: { label: "Notice", color: "#1d4ed8", bg: "#dbeafe" },
  warning: { label: "Warning", color: "#b45309", bg: "#fef3c7" },
  critical: { label: "Critical", color: "#b91c1c", bg: "#fee2e2" },
  expired: { label: "Expired", color: "#7f1d1d", bg: "#fecaca" },
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function formatDate(d: Date): string {
  return d.toLocaleString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  })
}

function recommendedAction(severity: Severity): string {
  switch (severity) {
    case "expired":
      return "Visitors are seeing security warnings now. Issue a new certificate and install it immediately."
    case "critical":
      return "Renew and install a new certificate today to avoid browser security warnings."
    case "warning":
      return "Schedule a renewal this week. If auto-renewal is configured, confirm that it is working."
    default:
      return "Plan your renewal. If auto-renewal is configured, no action may be needed — this is an early reminder."
  }
}

export function renderExpiryEmail(d: ExpiryEmailData): Omit<EmailMessage, "to"> {
  const style = SEVERITY_STYLE[d.severity]
  const host = d.port && d.port !== 443 ? `${d.hostname}:${d.port}` : d.hostname
  const issuer = d.issuer || "Unknown issuer"
  const expired = d.severity === "expired"
  const remaining = expired
    ? "Expired"
    : `${d.daysRemaining} day${d.daysRemaining === 1 ? "" : "s"}`
  const subject = expired
    ? `[${style.label}] SSL certificate for ${host} has expired`
    : `[${style.label}] SSL certificate for ${host} expires in ${remaining}`
  const action = recommendedAction(d.severity)
  const renewUrl = `${siteConfig.url.replace(/\/$/, "")}/ssl-generator#generator`
  const checkUrl = `${siteConfig.url.replace(/\/$/, "")}/ssl-generator?check=${encodeURIComponent(d.hostname)}#checker`

  const text = [
    subject,
    "",
    `Domain:          ${host}`,
    `Issuer:          ${issuer}`,
    `Expires:         ${formatDate(d.validTo)}`,
    `Remaining:       ${remaining}`,
    `Severity:        ${style.label}`,
    "",
    `Recommended action: ${action}`,
    "",
    `Generate a new certificate: ${renewUrl}`,
    `Check the live certificate: ${checkUrl}`,
    "",
    `— ${siteConfig.name} monitoring (${siteConfig.company})`,
    "You receive this because this address is a notification recipient for the domain above.",
  ].join("\n")

  const row = (label: string, value: string) => `
    <tr>
      <td style="padding:8px 0;color:#64748b;font-size:14px;width:140px;">${escapeHtml(label)}</td>
      <td style="padding:8px 0;color:#0f172a;font-size:14px;font-weight:600;">${escapeHtml(value)}</td>
    </tr>`

  const html = `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:24px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #e2e8f0;">
        <tr><td style="background:#0f172a;padding:20px 28px;color:#ffffff;font-size:18px;font-weight:700;">
          ${escapeHtml(siteConfig.name)} <span style="color:#22c55e;">Monitoring</span>
        </td></tr>
        <tr><td style="padding:28px;">
          <span style="display:inline-block;padding:4px 10px;border-radius:999px;background:${style.bg};color:${style.color};font-size:12px;font-weight:700;text-transform:uppercase;letter-spacing:.04em;">${style.label}</span>
          <h1 style="margin:16px 0 8px;font-size:22px;line-height:1.3;color:#0f172a;">
            ${expired ? `The SSL certificate for ${escapeHtml(host)} has expired` : `The SSL certificate for ${escapeHtml(host)} expires in ${escapeHtml(remaining)}`}
          </h1>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:16px 0;border-top:1px solid #e2e8f0;border-bottom:1px solid #e2e8f0;">
            ${row("Domain", host)}
            ${row("Issuer", issuer)}
            ${row("Expires", formatDate(d.validTo))}
            ${row("Remaining", remaining)}
            ${row("Severity", style.label)}
          </table>
          <p style="margin:0 0 20px;padding:14px 16px;background:#f8fafc;border-left:4px solid ${style.color};color:#334155;font-size:14px;line-height:1.5;">
            <strong>Recommended action:</strong> ${escapeHtml(action)}
          </p>
          <a href="${escapeHtml(renewUrl)}" style="display:inline-block;background:#16a34a;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600;font-size:14px;">Generate a new certificate</a>
          <a href="${escapeHtml(checkUrl)}" style="display:inline-block;margin-left:8px;color:#16a34a;text-decoration:none;padding:12px 4px;font-weight:600;font-size:14px;">Check live certificate →</a>
        </td></tr>
        <tr><td style="padding:16px 28px;background:#f8fafc;color:#94a3b8;font-size:12px;line-height:1.5;">
          Sent by ${escapeHtml(siteConfig.name)} monitoring · ${escapeHtml(siteConfig.company)}<br>
          You receive this because this address is a notification recipient for ${escapeHtml(host)}.
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`

  return { subject, html, text }
}

export function renderTestEmail(): Omit<EmailMessage, "to"> {
  const subject = `${siteConfig.name} monitoring: SMTP test`
  const text = `This is a test message from ${siteConfig.name} monitoring. If you received it, SMTP is configured correctly.`
  const html = `<!DOCTYPE html><html><body style="font-family:Arial,sans-serif;color:#0f172a;"><p>${escapeHtml(text)}</p></body></html>`
  return { subject, html, text }
}
