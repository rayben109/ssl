"use client"

import { useActionState, useEffect, useState, useTransition } from "react"
import { Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { ActionState, FormAction } from "@/lib/action-state"

export function UserLimitForm({ id, email, limit, defaultLimit, action: serverAction }: { id: string; email: string; limit: number | null; defaultLimit: number; action: FormAction }) {
  const [state, action, pending] = useActionState(serverAction, null)
  useEffect(() => {
    if (state) (state.ok ? toast.success : toast.error)(state.message)
  }, [state])
  return (
    <form action={action} className="flex items-center gap-1.5">
      <input type="hidden" name="id" value={id} />
      <Input
        name="limit"
        inputMode="numeric"
        defaultValue={limit ?? ""}
        placeholder={String(defaultLimit)}
        aria-label={`Domain limit for ${email} (blank for default ${defaultLimit})`}
        className="h-8 w-16 text-right tabular-nums"
      />
      <Button type="submit" size="sm" variant="ghost" disabled={pending} className="h-8 px-2">
        {pending ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : "Set"}
      </Button>
    </form>
  )
}

export function UserDisableButton({ id, email, disabled, action }: { id: string; email: string; disabled: boolean; action: (id: string, disabled: boolean) => Promise<ActionState> }) {
  const [pending, start] = useTransition()
  const [confirming, setConfirming] = useState(false)
  const run = () =>
    start(async () => {
      const r = await action(id, !disabled)
      if (r) (r.ok ? toast.success : toast.error)(r.message)
      setConfirming(false)
    })
  if (!disabled && confirming) {
    return (
      <span className="inline-flex items-center gap-1">
        <Button size="sm" variant="destructive" className="h-8" onClick={run} disabled={pending} aria-label={`Confirm disabling ${email}`}>
          {pending ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : "Disable"}
        </Button>
        <Button size="sm" variant="ghost" className="h-8" onClick={() => setConfirming(false)}>
          Cancel
        </Button>
      </span>
    )
  }
  return (
    <Button
      size="sm"
      variant="outline"
      className="h-8"
      disabled={pending}
      onClick={disabled ? run : () => setConfirming(true)}
      aria-label={`${disabled ? "Enable" : "Disable"} ${email}`}
    >
      {pending ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : disabled ? "Enable" : "Disable"}
    </Button>
  )
}
