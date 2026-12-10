/** Who is signed in, for the public (statically rendered) pages. Never cached. */
import { NextResponse } from "next/server"
import { isAdminEmail } from "@/lib/accounts/admin"
import { getCurrentUser } from "@/lib/accounts/request"

export const dynamic = "force-dynamic"

export async function GET() {
  const user = await getCurrentUser()
  const body = user ? { signedIn: true, email: user.email, isAdmin: isAdminEmail(user.email) } : { signedIn: false }
  return NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } })
}
