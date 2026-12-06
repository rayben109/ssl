/** Form-field parsing shared by the admin and customer dashboards. */
import { ValidationError } from "./registry"

export const str = (form: FormData, key: string) => String(form.get(key) ?? "").trim()

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** "a@x.com, b@y.com" or one per line. */
export function parseEmails(raw: string): string[] {
  return raw.split(/[\s,;]+/).map((e) => e.trim()).filter(Boolean)
}

/** "30, 14, 7, 1, expired" -> [30,14,7,1,0]; blank -> null (use the global default). */
export function parseThresholds(raw: string): number[] | null {
  if (!raw) return null
  const days = raw.split(/[\s,]+/).filter(Boolean).map((t) => (t.toLowerCase() === "expired" ? 0 : Number(t)))
  if (days.some((d) => !Number.isInteger(d) || d < 0 || d > 365)) {
    throw new ValidationError('Alert days must be whole numbers from 0 to 365, or "expired".')
  }
  return days
}
