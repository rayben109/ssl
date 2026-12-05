/**
 * Transactional email templates.
 *
 * Email clients ignore <style> blocks, flexbox and most modern CSS, so the
 * layout is nested tables with inline styles only. Colours come from the site
 * theme (app/globals.css): navy primary #10213e, emerald accent #009d5b.
 * Every dynamic value goes through escapeHtml.
 */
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

const BRAND = {
  navy: "#10213e",
  ink: "#0b1628",
  navyTrack: "#22324f",
  emerald: "#009d5b",
  text: "#0f172a",
  body: "#334155",
  muted: "#64748b",
  hairline: "#e5e9f0",
  canvas: "#f3f5f8",
  surface: "#f8fafc",
}

const FONT = "'Inter','Segoe UI',-apple-system,BlinkMacSystemFont,Roboto,Helvetica,Arial,sans-serif"
const MONO = "'Geist Mono','SFMono-Regular',Menlo,Consolas,'Liberation Mono',monospace"

/** `accent` is for light surfaces; `onDark`/`pill` for the navy status panel. */
const SEVERITY_STYLE: Record<Severity, { label: string; accent: string; onDark: string; pill: string }> = {
  info: { label: "Notice", accent: "#2563eb", onDark: "#7aa7ff", pill: "#1a2f57" },
  warning: { label: "Warning", accent: "#d97706", onDark: "#fbbf24", pill: "#3a2c0f" },
  critical: { label: "Critical", accent: "#dc2626", onDark: "#f87171", pill: "#401720" },
  expired: { label: "Expired", accent: "#991b1b", onDark: "#fca5a5", pill: "#4a1219" },
}

export function escapeHtml(s: string): string {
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

const baseUrl = () => siteConfig.url.replace(/\/+$/, "")
const logoUrl = () => (/^https?:\/\//.test(siteConfig.logo) ? siteConfig.logo : `${baseUrl()}${siteConfig.logo}`)
const siteHost = () => baseUrl().replace(/^https?:\/\//, "")

/** Table-based button; renders as a solid block in Outlook. */
function button(href: string, label: string, variant: "primary" | "secondary"): string {
  const primary = variant === "primary"
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="display:inline-table;margin:0 8px 8px 0;">
  <tr><td align="center" bgcolor="${primary ? BRAND.emerald : "#ffffff"}" style="border-radius:10px;${primary ? "" : `border:1px solid ${BRAND.hairline};`}">
    <a href="${escapeHtml(href)}" target="_blank" style="display:inline-block;padding:13px 22px;font-family:${FONT};font-size:14px;font-weight:600;line-height:1;color:${primary ? "#ffffff" : BRAND.navy};text-decoration:none;border-radius:10px;">${escapeHtml(label)}</a>
  </td></tr>
</table>`
}

/** Shared shell: preheader, header with logo, white card, footer. `body` is trusted HTML. */
function layout(opts: { title: string; preheader: string; accent: string; body: string; footerNote: string }): string {
  const name = escapeHtml(siteConfig.name)
  return `<!DOCTYPE html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(opts.title)}</title>
</head>
<body style="margin:0;padding:0;background:${BRAND.canvas};-webkit-font-smoothing:antialiased;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${escapeHtml(opts.preheader)}${"&#8203;&nbsp;".repeat(60)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${BRAND.canvas}" style="background:${BRAND.canvas};">
  <tr><td align="center" style="padding:40px 16px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">

      <!-- Brand -->
      <tr><td style="padding:0 4px 20px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          <td style="vertical-align:middle;padding-right:10px;"><img src="${escapeHtml(logoUrl())}" width="32" height="32" alt="" style="display:block;border:0;border-radius:50%;"></td>
          <td style="vertical-align:middle;font-family:${FONT};font-size:16px;font-weight:700;letter-spacing:-0.01em;color:${BRAND.navy};">${name}</td>
        </tr></table>
      </td></tr>

      <!-- Card -->
      <tr><td bgcolor="#ffffff" style="background:#ffffff;border:1px solid ${BRAND.hairline};border-radius:16px;overflow:hidden;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
          <tr><td height="4" bgcolor="${opts.accent}" style="height:4px;line-height:4px;font-size:0;background:${opts.accent};border-radius:16px 16px 0 0;">&nbsp;</td></tr>
          <tr><td style="padding:36px 36px 32px;font-family:${FONT};">
            ${opts.body}
          </td></tr>
        </table>
      </td></tr>

      <!-- Footer -->
      <tr><td style="padding:28px 8px 0;font-family:${FONT};font-size:12px;line-height:1.6;color:${BRAND.muted};text-align:center;">
        ${escapeHtml(opts.footerNote)}<br>
        Questions? Write to <a href="mailto:${escapeHtml(siteConfig.supportEmail)}" style="color:${BRAND.navy};text-decoration:underline;">${escapeHtml(siteConfig.supportEmail)}</a>
        <div style="padding-top:14px;color:#94a3b8;">
          ${name} by ${escapeHtml(siteConfig.company)} &nbsp;·&nbsp; <a href="${escapeHtml(baseUrl())}" style="color:#94a3b8;text-decoration:none;">${escapeHtml(siteHost())}</a>
        </div>
      </td></tr>

    </table>
  </td></tr>
</table>
</body>
</html>`
}

/** Bar showing how much of the alert window is left. */
function meter(fraction: number, color: string): string {
  const pct = Math.round(Math.min(1, Math.max(0, fraction)) * 100)
  const cell = (w: number, bg: string) =>
    `<td width="${w}%" height="6" bgcolor="${bg}" style="width:${w}%;height:6px;line-height:6px;font-size:0;background:${bg};">&nbsp;</td>`
  const cells = pct <= 0 ? cell(100, BRAND.navyTrack) : pct >= 100 ? cell(100, color) : cell(Math.max(pct, 3), color) + cell(100 - Math.max(pct, 3), BRAND.navyTrack)
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-radius:3px;overflow:hidden;"><tr>${cells}</tr></table>`
}

function detailRow(label: string, value: string, opts: { mono?: boolean; last?: boolean } = {}): string {
  return `<tr>
  <td style="padding:14px 0;${opts.last ? "" : `border-bottom:1px solid ${BRAND.hairline};`}font-family:${FONT};font-size:13px;color:${BRAND.muted};width:38%;vertical-align:top;">${escapeHtml(label)}</td>
  <td style="padding:14px 0;${opts.last ? "" : `border-bottom:1px solid ${BRAND.hairline};`}font-family:${opts.mono ? MONO : FONT};font-size:14px;font-weight:600;color:${BRAND.text};text-align:right;vertical-align:top;word-break:break-word;">${escapeHtml(value)}</td>
</tr>`
}

export function renderExpiryEmail(d: ExpiryEmailData): Omit<EmailMessage, "to"> {
  const style = SEVERITY_STYLE[d.severity]
  const host = d.port && d.port !== 443 ? `${d.hostname}:${d.port}` : d.hostname
  const issuer = d.issuer || "Unknown issuer"
  const expired = d.severity === "expired"
  const days = Math.max(0, d.daysRemaining)
  const remaining = expired ? "Expired" : `${days} day${days === 1 ? "" : "s"}`
  const subject = expired
    ? `[${style.label}] SSL certificate for ${host} has expired`
    : `[${style.label}] SSL certificate for ${host} expires in ${remaining}`
  const headline = expired
    ? `The SSL certificate for ${host} has expired`
    : `The SSL certificate for ${host} expires in ${remaining}`
  // Shorter on-card headline: the domain is already in the status panel and details.
  const cardHeadline = expired ? "Your SSL certificate has expired" : `Your SSL certificate expires in ${remaining}`
  const action = recommendedAction(d.severity)
  const stage = d.thresholdDays === 0 ? "Expiry alert" : `${d.thresholdDays}-day reminder`
  const expires = formatDate(d.validTo)
  const renewUrl = `${baseUrl()}/ssl-generator#generator`
  const checkUrl = `${baseUrl()}/ssl-generator?check=${encodeURIComponent(d.hostname)}#checker`
  const footerNote = `You're receiving this because this address is an alert recipient for ${host}.`

  const text = [
    headline,
    "",
    `Status:     ${style.label}`,
    `Domain:     ${host}`,
    `Issuer:     ${issuer}`,
    `Expires:    ${expires}`,
    `Remaining:  ${remaining}`,
    `Alert:      ${stage}`,
    "",
    "What to do next",
    action,
    "",
    `Renew your certificate:     ${renewUrl}`,
    `Check the live certificate: ${checkUrl}`,
    "",
    "—",
    `${siteConfig.name} by ${siteConfig.company}`,
    footerNote,
    `Questions? ${siteConfig.supportEmail}`,
  ].join("\n")

  const scaleDays = Math.max(30, d.thresholdDays)
  const statusFigure = expired
    ? `<div style="font-family:${FONT};font-size:40px;line-height:1.1;font-weight:700;letter-spacing:-0.02em;color:#ffffff;">Expired</div>
       <div style="padding-top:6px;font-family:${FONT};font-size:13px;color:#a8b3c7;">since ${escapeHtml(expires)}</div>`
    : `<div style="font-family:${FONT};font-size:56px;line-height:1;font-weight:700;letter-spacing:-0.03em;color:#ffffff;">${days}</div>
       <div style="padding-top:6px;font-family:${FONT};font-size:13px;color:#a8b3c7;">day${days === 1 ? "" : "s"} remaining &nbsp;·&nbsp; expires ${escapeHtml(d.validTo.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }))}</div>`

  const body = `
<div style="font-size:12px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:${BRAND.muted};">Certificate monitoring</div>
<h1 style="margin:10px 0 24px;font-family:${FONT};font-size:24px;line-height:1.3;font-weight:700;letter-spacing:-0.02em;color:${BRAND.text};">${escapeHtml(cardHeadline)}</h1>

<!-- Status panel -->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${BRAND.ink}" style="background:${BRAND.ink};border-radius:14px;">
  <tr><td style="padding:24px 24px 22px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
      <td style="vertical-align:top;">
        <span style="display:inline-block;padding:5px 11px;border-radius:999px;background:${style.pill};font-family:${FONT};font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:${style.onDark};">&#9679;&nbsp; ${style.label}</span>
      </td>
      <td align="right" style="vertical-align:top;font-family:${MONO};font-size:12px;color:#a8b3c7;word-break:break-all;">${escapeHtml(host)}</td>
    </tr></table>
    <div style="padding:22px 0 20px;">${statusFigure}</div>
    ${meter(expired ? 0 : days / scaleDays, style.onDark)}
  </td></tr>
</table>

<!-- Details -->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:12px 0 8px;">
  ${detailRow("Domain", host, { mono: true })}
  ${detailRow("Issuer", issuer)}
  ${detailRow("Expires", expires)}
  ${detailRow("Alert", stage, { last: true })}
</table>

<!-- Next step -->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${BRAND.surface}" style="background:${BRAND.surface};border-radius:12px;margin:16px 0 28px;">
  <tr>
    <td width="3" bgcolor="${style.accent}" style="width:3px;background:${style.accent};border-radius:12px 0 0 12px;font-size:0;">&nbsp;</td>
    <td style="padding:18px 20px;font-family:${FONT};">
      <div style="font-size:13px;font-weight:700;color:${BRAND.text};padding-bottom:4px;">What to do next</div>
      <div style="font-size:14px;line-height:1.6;color:${BRAND.body};">${escapeHtml(action)}</div>
    </td>
  </tr>
</table>

${button(renewUrl, "Renew certificate", "primary")}${button(checkUrl, "Check live certificate", "secondary")}`

  const html = layout({
    title: subject,
    preheader: expired
      ? `${host} is serving an expired certificate. Visitors see security warnings.`
      : `${host} — certificate expires ${expires}. ${action}`,
    accent: style.accent,
    body,
    footerNote,
  })

  return { subject, html, text }
}

export function renderTestEmail(): Omit<EmailMessage, "to"> {
  const subject = `${siteConfig.name} · Your alert emails are set up`
  const sentAt = formatDate(new Date())
  const footerNote = "You're receiving this because someone sent a test from your monitoring setup."
  const text = [
    "Your alert emails are set up",
    "",
    `This test from ${siteConfig.name} monitoring reached your inbox, so certificate expiry alerts will be delivered here too.`,
    "",
    `Sent: ${sentAt}`,
    "",
    "—",
    `${siteConfig.name} by ${siteConfig.company}`,
    footerNote,
  ].join("\n")

  const body = `
<div style="font-size:12px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:${BRAND.muted};">Delivery test</div>
<h1 style="margin:10px 0 14px;font-family:${FONT};font-size:24px;line-height:1.3;font-weight:700;letter-spacing:-0.02em;color:${BRAND.text};">Your alert emails are set up</h1>
<p style="margin:0 0 24px;font-family:${FONT};font-size:15px;line-height:1.65;color:${BRAND.body};">This test from ${escapeHtml(siteConfig.name)} monitoring reached your inbox, so certificate expiry alerts will be delivered here too. Nothing else is needed.</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${BRAND.surface}" style="background:${BRAND.surface};border-radius:12px;">
  <tr><td style="padding:16px 20px;font-family:${FONT};font-size:13px;color:${BRAND.muted};">
    <span style="color:${BRAND.emerald};font-weight:700;">&#10003;&nbsp; Delivered</span> &nbsp;·&nbsp; ${escapeHtml(sentAt)}
  </td></tr>
</table>`

  const html = layout({
    title: subject,
    preheader: "This confirms certificate expiry alerts will reach this inbox.",
    accent: BRAND.emerald,
    body,
    footerNote,
  })
  return { subject, html, text }
}

export function renderMagicLinkEmail(opts: { url: string; email: string; expiresMinutes: number }): Omit<EmailMessage, "to"> {
  const subject = `Sign in to ${siteConfig.name}`
  const footerNote = `Someone asked to sign in to ${siteConfig.name} as ${opts.email}. If that wasn't you, ignore this email: nothing happens unless the link is used.`
  const text = [
    `Sign in to ${siteConfig.name}`,
    "",
    `Open this link to sign in. It works once and expires in ${opts.expiresMinutes} minutes:`,
    opts.url,
    "",
    "—",
    `${siteConfig.name} by ${siteConfig.company}`,
    footerNote,
  ].join("\n")

  const body = `
<div style="font-size:12px;font-weight:600;letter-spacing:0.08em;text-transform:uppercase;color:${BRAND.muted};">Sign in</div>
<h1 style="margin:10px 0 14px;font-family:${FONT};font-size:24px;line-height:1.3;font-weight:700;letter-spacing:-0.02em;color:${BRAND.text};">Your sign-in link</h1>
<p style="margin:0 0 24px;font-family:${FONT};font-size:15px;line-height:1.65;color:${BRAND.body};">Use the button below to sign in as <strong style="color:${BRAND.text};">${escapeHtml(opts.email)}</strong>. It works once and expires in ${opts.expiresMinutes} minutes.</p>
${button(opts.url, `Sign in to ${siteConfig.name}`, "primary")}
<p style="margin:20px 0 0;font-family:${FONT};font-size:12px;line-height:1.6;color:${BRAND.muted};word-break:break-all;">Or paste this link into your browser:<br><a href="${escapeHtml(opts.url)}" style="color:${BRAND.navy};">${escapeHtml(opts.url)}</a></p>`

  const html = layout({
    title: subject,
    preheader: `Your one-time sign-in link. It expires in ${opts.expiresMinutes} minutes.`,
    accent: BRAND.emerald,
    body,
    footerNote,
  })
  return { subject, html, text }
}
