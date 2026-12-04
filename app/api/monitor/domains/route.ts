import { NextResponse } from "next/server"
import { requireBearer } from "@/lib/auth/bearer"
import { getDb, isDatabaseConfigured } from "@/lib/db/client"
import { addDomain, listDomains, ValidationError } from "@/lib/monitoring/registry"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * Admin API for the monitoring registry (no UI or user accounts yet).
 * Protected by `Authorization: Bearer $MONITOR_ADMIN_TOKEN`.
 */
function guard(request: Request) {
  const auth = requireBearer(request, "MONITOR_ADMIN_TOKEN")
  if (!auth.ok) return auth.response
  if (!isDatabaseConfigured()) {
    return NextResponse.json({ error: "DATABASE_URL is not configured" }, { status: 503 })
  }
  return null
}

export async function GET(request: Request) {
  const denied = guard(request)
  if (denied) return denied
  const ownerId = new URL(request.url).searchParams.get("ownerId")
  const domains = await listDomains(getDb(), ownerId === null ? {} : { ownerId })
  return NextResponse.json({ domains })
}

export async function POST(request: Request) {
  const denied = guard(request)
  if (denied) return denied
  const body = await request.json().catch(() => null)
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "JSON body required" }, { status: 400 })
  }
  try {
    const domain = await addDomain(getDb(), body)
    return NextResponse.json({ domain }, { status: 201 })
  } catch (err) {
    if (err instanceof ValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    throw err
  }
}
