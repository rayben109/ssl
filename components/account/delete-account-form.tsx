"use client"

import { useActionState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { FormAction } from "@/lib/action-state"

export function DeleteAccountForm({ email, action: serverAction }: { email: string; action: FormAction }) {
  const [state, action, pending] = useActionState(serverAction, null)
  return (
    <form action={action} className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="confirm-email">
          Type <span className="font-medium text-foreground">{email}</span> to confirm
        </Label>
        <Input
          id="confirm-email"
          name="confirm"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={state && !state.ok ? true : undefined}
          aria-describedby={state && !state.ok ? "delete-error" : undefined}
        />
      </div>
      {state && !state.ok && (
        <p id="delete-error" role="alert" className="text-sm text-red-600 dark:text-red-400">
          {state.message}
        </p>
      )}
      <Button type="submit" variant="destructive" disabled={pending} className="gap-2">
        {pending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
        Delete my account
      </Button>
    </form>
  )
}
