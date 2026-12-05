"use client"

import { useActionState } from "react"
import { Loader2, MailCheck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { sendLoginLink } from "./actions"

export function LoginForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(sendLoginLink, null)

  if (state?.ok) {
    return (
      <div className="text-center" role="status">
        <span className="mx-auto flex size-11 items-center justify-center rounded-full bg-accent/10 text-accent">
          <MailCheck className="size-5" aria-hidden="true" />
        </span>
        <p className="mt-4 font-medium text-foreground">{state.message}</p>
        <p className="mt-1.5 text-sm text-muted-foreground">
          We sent a sign-in link to <span className="font-medium text-foreground">{state.email}</span>. It expires in 15
          minutes. Check spam if it hasn&apos;t arrived.
        </p>
      </div>
    )
  }

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next} />
      <div className="space-y-1.5">
        <Label htmlFor="email">Email address</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="you@company.com"
          required
          autoFocus
          aria-invalid={state && !state.ok ? true : undefined}
          aria-describedby={state && !state.ok ? "login-error" : undefined}
        />
      </div>
      {state && !state.ok && (
        <p id="login-error" role="alert" className="text-sm text-red-600 dark:text-red-400">
          {state.message}
        </p>
      )}
      <Button type="submit" className="w-full gap-2" disabled={pending}>
        {pending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
        Email me a sign-in link
      </Button>
    </form>
  )
}
