"use client"

import { useActionState } from "react"
import Link from "next/link"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { confirmSignIn } from "@/app/login/actions"

export function ConfirmForm({ token, next }: { token: string; next: string }) {
  const [state, action, pending] = useActionState(confirmSignIn, null)
  if (state && !state.ok) {
    return (
      <div role="alert" className="space-y-4 text-center">
        <p className="text-sm text-muted-foreground">{state.message}</p>
        <Button asChild className="w-full">
          <Link href="/login">Get a new link</Link>
        </Button>
      </div>
    )
  }
  return (
    <form action={action}>
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="next" value={next} />
      <Button type="submit" className="w-full gap-2" disabled={pending} autoFocus>
        {pending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
        Sign in
      </Button>
    </form>
  )
}
