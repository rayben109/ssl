import { createHash, timingSafeEqual } from "node:crypto"
import { NextResponse } from "next/server"

type Env = Record<string, string | undefined>

const MIN_SECRET_LENGTH = 16

function digest(s: string) {
  return createHash("sha256").update(s).digest()
}

/** Constant-time comparison (hashing first makes lengths equal). */
export function secretsMatch(provided: string, expected: string): boolean {
  return timingSafeEqual(digest(provided), digest(expected))
}

export type AuthResult = { ok: true } | { ok: false; response: NextResponse }

/**
 * Require `Authorization: Bearer <secret>` where the secret comes from `envName`.
 * Fails closed: if the secret isn't configured (or is too short) every request is refused.
 */
export function requireBearer(request: Request, envName: string, env: Env = process.env): AuthResult {
  const expected = env[envName]
  if (!expected || expected.length < MIN_SECRET_LENGTH) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: `${envName} is not configured (min ${MIN_SECRET_LENGTH} characters); endpoint disabled` },
        { status: 503 },
      ),
    }
  }
  const header = request.headers.get("authorization") ?? ""
  const match = header.match(/^Bearer\s+(.+)$/i)
  if (!match || !secretsMatch(match[1].trim(), expected)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Unauthorized" }, { status: 401, headers: { "WWW-Authenticate": "Bearer" } }),
    }
  }
  return { ok: true }
}
