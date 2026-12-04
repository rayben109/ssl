/** Shared by the browser and the API routes. */

const DOMAIN_REGEX = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Turns whatever the user pasted ("https://www.Example.com/path", "*.example.com")
 * into a bare hostname ("example.com"). Pass stripWww to also drop a leading "www.".
 */
export function normalizeDomain(raw: string, { stripWww = false } = {}): string {
  let d = String(raw ?? "").trim().toLowerCase()
  d = d.replace(/^[a-z]+:\/\//, "") // scheme
  d = d.replace(/[/?#].*$/, "") // path, query, hash
  d = d.replace(/:\d+$/, "") // port
  d = d.replace(/^\*\./, "") // wildcard prefix — use the Wildcard switch instead
  d = d.replace(/\.$/, "") // trailing dot
  if (stripWww) d = d.replace(/^www\./, "")
  return d
}

export function isValidDomain(domain: string): boolean {
  return DOMAIN_REGEX.test(domain)
}

export function isValidEmail(email: string): boolean {
  return EMAIL_REGEX.test(String(email ?? "").trim())
}
