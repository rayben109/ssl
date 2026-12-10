/**
 * Customer accounts that are also administrators.
 *
 * ADMIN_EMAILS is a comma-separated list; when it is unset the default below
 * applies. An admin signs in with the normal emailed link and then:
 *  - can open /admin without the admin password, and
 *  - sees the platform domains (no owner) next to their own in /dashboard,
 *    with no plan limit.
 */
type Env = Record<string, string | undefined>

export const DEFAULT_ADMIN_EMAILS = ["codeeitright@gmail.com"]

export function adminEmails(env: Env = process.env): string[] {
  const raw = env.ADMIN_EMAILS
  if (raw === undefined) return DEFAULT_ADMIN_EMAILS
  return raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
}

export function isAdminEmail(email: string | null | undefined, env: Env = process.env): boolean {
  return Boolean(email) && adminEmails(env).includes(email!.trim().toLowerCase())
}
