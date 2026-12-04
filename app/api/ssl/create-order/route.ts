import { NextResponse } from "next/server"
import * as acme from "acme-client"
import { isValidDomain, isValidEmail, normalizeDomain } from "@/lib/domain"
import { envLimit, rateLimit } from "@/lib/rate-limit"

// acme-client needs the Node.js runtime (uses node:crypto + outbound TLS)
export const runtime = "nodejs"
export const maxDuration = 60

function getDirectoryUrl(mode?: string) {
  return mode === "staging"
    ? acme.directory.letsencrypt.staging
    : acme.directory.letsencrypt.production
}

/**
 * Step 1 of the ACME flow (modeled after afosto/yaac):
 * - create a Let's Encrypt account
 * - create an order for the requested domain(s)
 * - return the DNS-01 challenge TXT records the user must add
 *
 * The account key + order URL are returned to the client so the flow can be
 * completed statelessly on the /generate call (no server-side session needed).
 */
export async function POST(request: Request) {
  // Each order creates a Let's Encrypt account + order; keep this tight so a
  // single visitor can't burn through Let's Encrypt's rate limits for your IP.
  const limited = rateLimit(request, "create-order", envLimit("RATE_LIMIT_ORDERS_PER_HOUR", 10), 60 * 60_000)
  if (limited) return limited

  try {
    const body = await request.json()
    const domain = normalizeDomain(body?.domain ?? "")
    const email = String(body?.email ?? "").trim()
    const wildcard = Boolean(body?.wildcard)
    const mode = body?.mode === "staging" ? "staging" : "production"

    if (!domain || !email) {
      return NextResponse.json(
        { error: "Domain and email are required" },
        { status: 400 },
      )
    }
    if (!isValidDomain(domain)) {
      return NextResponse.json({ error: "Invalid domain name" }, { status: 400 })
    }
    if (!isValidEmail(email)) {
      return NextResponse.json({ error: "Invalid email address" }, { status: 400 })
    }

    const accountKey = await acme.crypto.createPrivateKey()
    const client = new acme.Client({
      directoryUrl: getDirectoryUrl(mode),
      accountKey,
    })

    await client.createAccount({
      termsOfServiceAgreed: true,
      contact: [`mailto:${email}`],
    })

    const identifiers: { type: "dns"; value: string }[] = [
      { type: "dns", value: domain },
    ]
    if (wildcard) {
      identifiers.push({ type: "dns", value: `*.${domain}` })
    }

    const order = await client.createOrder({ identifiers })
    const authorizations = await client.getAuthorizations(order)

    const records: { name: string; value: string; identifier: string }[] = []
    for (const authz of authorizations) {
      const challenge = authz.challenges.find((c) => c.type === "dns-01")
      if (!challenge) {
        throw new Error(
          `No DNS-01 challenge available for ${authz.identifier.value}`,
        )
      }
      const value = await client.getChallengeKeyAuthorization(challenge)
      const baseDomain = authz.identifier.value.replace(/^\*\./, "")
      records.push({
        name: `_acme-challenge.${baseDomain}`,
        value,
        identifier: authz.identifier.value,
      })
    }

    return NextResponse.json({
      success: true,
      accountKey: accountKey.toString(),
      accountUrl: client.getAccountUrl(),
      orderUrl: order.url,
      records,
      domain,
      mode,
    })
  } catch (err) {
    console.error("[create-order] error:", err)
    return NextResponse.json(
      {
        error:
          err instanceof Error ? err.message : "Failed to create ACME order",
      },
      { status: 500 },
    )
  }
}
