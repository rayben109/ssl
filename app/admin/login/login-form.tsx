"use client"

import { useActionState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { login } from "../actions"

export function LoginForm() {
  const [state, action, pending] = useActionState(login, null)
  return (
    <form action={action} className="space-y-4">
      {/* Lets password managers file the entry under a stable username. */}
      <input type="text" name="username" value="admin" autoComplete="username" readOnly hidden />
      <div className="space-y-1.5">
        <Label htmlFor="password">Admin password</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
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
        Sign in
      </Button>
    </form>
  )
}
