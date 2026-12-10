"use client"

import { startTransition, useActionState, useEffect, useState, useTransition } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Loader2, Mail, Play, Plus, RefreshCw, Trash2 } from "lucide-react"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import type { ActionState, FormAction, IdAction, PlainAction } from "@/lib/action-state"

/*
 * Shared by the admin and customer dashboards. Each page passes in its own
 * server actions, and those actions do their own authorization.
 */

function announce(state: ActionState) {
  if (!state) return
  if (state.ok) toast.success(state.message)
  else toast.error(state.message)
}

/** Toast whenever a form action returns a new result. */
function useAnnounce(state: ActionState) {
  useEffect(() => announce(state), [state])
}

/**
 * React 19 resets a <form action> after every submission, which would wipe the
 * admin's input when validation fails. Submitting through onSubmit keeps it.
 */
function keepValues(dispatch: (form: FormData) => void) {
  return (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    startTransition(() => dispatch(form))
  }
}

function Spinner({ show, children }: { show: boolean; children: React.ReactNode }) {
  return show ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <>{children}</>
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  )
}

export function AddDomainForm({
  action: serverAction,
  recipientsPlaceholder = "ops@example.com, cto@example.com",
  defaultHostname,
}: {
  action: FormAction
  recipientsPlaceholder?: string
  /** Prefills the domain, e.g. when arriving from the SSL generator. */
  defaultHostname?: string
}) {
  const [state, action, pending] = useActionState(serverAction, null)
  const [key, setKey] = useState(0)
  useAnnounce(state)
  // Clear the form after a successful add.
  useEffect(() => {
    if (state?.ok) setKey((k) => k + 1)
  }, [state])

  return (
    <form key={key} onSubmit={keepValues(action)} className="grid gap-4 sm:grid-cols-[2fr_1fr] lg:grid-cols-[2fr_90px_2fr_1fr_auto] lg:items-end">
      <Field id="add-hostname" label="Domain">
        <Input id="add-hostname" name="hostname" placeholder="example.com" required autoComplete="off" spellCheck={false} defaultValue={key === 0 ? defaultHostname : undefined} autoFocus={Boolean(defaultHostname) && key === 0} />
      </Field>
      <Field id="add-port" label="Port">
        <Input id="add-port" name="port" inputMode="numeric" placeholder="443" />
      </Field>
      <Field id="add-recipients" label="Alert emails">
        <Input id="add-recipients" name="recipients" placeholder={recipientsPlaceholder} autoComplete="off" />
      </Field>
      <Field id="add-label" label="Label (optional)">
        <Input id="add-label" name="label" placeholder="Main website" />
      </Field>
      <Button type="submit" disabled={pending} className="gap-2 sm:col-span-2 lg:col-span-1">
        <Spinner show={pending}>
          <Plus className="size-4" aria-hidden="true" />
        </Spinner>
        Add &amp; check
      </Button>
    </form>
  )
}

export function CheckNowButton({ id, action, size = "sm", label = "Check now" }: { id: string; action: IdAction; size?: "sm" | "default"; label?: string }) {
  const [pending, start] = useTransition()
  const router = useRouter()
  return (
    <Button
      type="button"
      variant="outline"
      size={size}
      disabled={pending}
      className="gap-2"
      onClick={() =>
        start(async () => {
          announce(await action(id))
          router.refresh()
        })
      }
    >
      <Spinner show={pending}>
        <RefreshCw className="size-4" aria-hidden="true" />
      </Spinner>
      {pending ? "Checking…" : label}
    </Button>
  )
}

export function RunAllButton({
  action,
  label = "Run due checks",
  pendingLabel = "Running…",
  variant = "default",
}: {
  action: PlainAction
  label?: string
  pendingLabel?: string
  variant?: "default" | "outline"
}) {
  const [pending, start] = useTransition()
  const router = useRouter()
  return (
    <Button
      type="button"
      size="sm"
      variant={variant}
      disabled={pending}
      className="gap-2"
      onClick={() =>
        start(async () => {
          announce(await action())
          router.refresh()
        })
      }
    >
      <Spinner show={pending}>
        <Play className="size-4" aria-hidden="true" />
      </Spinner>
      {pending ? pendingLabel : label}
    </Button>
  )
}

export function DeleteDomainButton({ id, hostname, action, redirectTo }: { id: string; hostname: string; action: IdAction; redirectTo: string }) {
  const [pending, start] = useTransition()
  const router = useRouter()
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="gap-2 text-red-600 hover:bg-red-500/10 hover:text-red-600 dark:text-red-400">
          <Trash2 className="size-4" aria-hidden="true" />
          Remove
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Stop monitoring {hostname}?</AlertDialogTitle>
          <AlertDialogDescription>
            This deletes the domain with its recipients, check history and alert history. It can&apos;t be undone, but
            you can add the domain again later.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            disabled={pending}
            className="bg-red-600 text-white hover:bg-red-700"
            onClick={(e) => {
              e.preventDefault()
              start(async () => {
                const r = await action(id)
                announce(r)
                if (r?.ok) router.push(redirectTo)
                router.refresh()
              })
            }}
          >
            {pending ? "Removing…" : "Remove domain"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

export function DomainSettingsForm(props: {
  action: FormAction
  intervalHint?: string
  id: string
  label: string | null
  recipients: string[]
  thresholds: number[] | null
  defaultThresholds: number[]
  intervalMinutes: number
  notifyEnabled: boolean
  enabled: boolean
}) {
  const [state, action, pending] = useActionState(props.action, null)
  useAnnounce(state)
  const show = (t: number[]) => t.map((d) => (d === 0 ? "expired" : d)).join(", ")

  return (
    <form onSubmit={keepValues(action)} className="space-y-5">
      <input type="hidden" name="id" value={props.id} />
      <Field id="set-recipients" label="Alert emails" hint="Separate with commas or new lines.">
        <Textarea id="set-recipients" name="recipients" rows={3} defaultValue={props.recipients.join("\n")} spellCheck={false} />
      </Field>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field
          id="set-thresholds"
          label="Alert at (days before expiry)"
          hint={`Leave empty for the default: ${show(props.defaultThresholds)}.`}
        >
          <Input id="set-thresholds" name="thresholds" defaultValue={props.thresholds ? show(props.thresholds) : ""} placeholder={show(props.defaultThresholds)} />
        </Field>
        <Field id="set-interval" label="Check every (minutes)" hint={props.intervalHint ?? "5 to 10080. 1440 = daily."}>
          <Input id="set-interval" name="checkIntervalMinutes" inputMode="numeric" defaultValue={props.intervalMinutes} />
        </Field>
      </div>
      <Field id="set-label" label="Label">
        <Input id="set-label" name="label" defaultValue={props.label ?? ""} placeholder="Main website" />
      </Field>
      <div className="flex flex-col gap-3 rounded-lg border border-border p-4 sm:flex-row sm:gap-8">
        <div className="flex items-center gap-3">
          <Switch id="set-notify" name="notifyEnabled" defaultChecked={props.notifyEnabled} />
          <Label htmlFor="set-notify" className="font-normal">Send email alerts</Label>
        </div>
        <div className="flex items-center gap-3">
          <Switch id="set-enabled" name="enabled" defaultChecked={props.enabled} />
          <Label htmlFor="set-enabled" className="font-normal">Monitoring active</Label>
        </div>
      </div>
      <Button type="submit" disabled={pending} className="gap-2">
        <Spinner show={pending}>{null}</Spinner>
        Save settings
      </Button>
    </form>
  )
}

export function TestEmailForm({ action: serverAction }: { action: FormAction }) {
  const [state, action, pending] = useActionState(serverAction, null)
  useAnnounce(state)
  return (
    <form action={action} className="flex flex-col gap-2 sm:flex-row">
      <Label htmlFor="test-to" className="sr-only">
        Send a test email to
      </Label>
      <Input id="test-to" name="to" type="email" placeholder="you@example.com" required className="sm:max-w-xs" />
      <Button type="submit" variant="outline" disabled={pending} className="gap-2">
        <Spinner show={pending}>
          <Mail className="size-4" aria-hidden="true" />
        </Spinner>
        Send test email
      </Button>
    </form>
  )
}
