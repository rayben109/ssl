import { NextResponse } from "next/server"
import { requireBearer } from "@/lib/auth/bearer"
import { getDb, isDatabaseConfigured } from "@/lib/db/client"
import { getDomain, markDue, removeDomain, updateDomain, ValidationError } from "@/lib/monitoring/registry"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

type Ctx = { params: Promise<{ id: string }> }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

async function guard(request: Request, ctx: Ctx) {
  const auth = requireBearer(request, "MONITOR_ADMIN_TOKEN")
  if (!auth.ok) return { denied: auth.response }
  if (!isDatabaseConfigured()) {
    return { denied: NextResponse.json({ error: "DATABASE_URL is not configured" }, { status: 503 }) }
  }
  const { id } = await ctx.params
  if (!UUID.test(id)) return { denied: NextResponse.json({ error: "Not found" }, { status: 404 }) }
  return { id }
}

export async function GET(request: Request, ctx: Ctx) {
  const g = await guard(request, ctx)
  if ("denied" in g) return g.denied
  const domain = await getDomain(getDb(), g.id)
  return domain ? NextResponse.json({ domain }) : NextResponse.json({ error: "Not found" }, { status: 404 })
}

/** Update preferences/recipients. Send {"checkNow": true} to make it due immediately. */
export async function PATCH(request: Request, ctx: Ctx) {
  const g = await guard(request, ctx)
  if ("denied" in g) return g.denied
  const body = await request.json().catch(() => null)
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "JSON body required" }, { status: 400 })
  }
  try {
    const { checkNow, ...patch } = body as { checkNow?: boolean } & Record<string, unknown>
    const db = getDb()
    const domain = await updateDomain(db, g.id, patch)
    if (!domain) return NextResponse.json({ error: "Not found" }, { status: 404 })
    if (checkNow) await markDue(db, g.id)
    return NextResponse.json({ domain: checkNow ? await getDomain(db, g.id) : domain })
  } catch (err) {
    if (err instanceof ValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    throw err
  }
}

export async function DELETE(request: Request, ctx: Ctx) {
  const g = await guard(request, ctx)
  if ("denied" in g) return g.denied
  const removed = await removeDomain(getDb(), g.id)
  return removed ? new NextResponse(null, { status: 204 }) : NextResponse.json({ error: "Not found" }, { status: 404 })
}
