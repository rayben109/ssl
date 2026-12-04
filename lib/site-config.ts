/**
 * Branding + contact details. Override any of these with environment
 * variables (see .env.example) so you can rebrand without touching code.
 *
 * Only NEXT_PUBLIC_* variables are used because these values render on the
 * client too. They are inlined at build time, so rebuild after changing them.
 */
export const siteConfig = {
  name: process.env.NEXT_PUBLIC_SITE_NAME || "Codeeit SSL",
  company: process.env.NEXT_PUBLIC_COMPANY_NAME || "Codeeit Technologies",
  // NEXT_PUBLIC_APP_URL is accepted as an alias (common name on existing Vercel projects)
  url: (process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_APP_URL || "https://codeeit.co.tz").replace(/\/+$/, ""),
  logo: process.env.NEXT_PUBLIC_LOGO_PATH || "/images/codeeit-logo.png",
  supportEmail: process.env.NEXT_PUBLIC_SUPPORT_EMAIL || "support@codeeit.co.tz",
  /** Digits only, international format, e.g. 255672232334. Empty hides the button. */
  whatsapp: process.env.NEXT_PUBLIC_WHATSAPP_NUMBER ?? "255672232334",
}
