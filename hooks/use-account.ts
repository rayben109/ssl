"use client"

import { useEffect, useState } from "react"

export type Account = { signedIn: false } | { signedIn: true; email: string; isAdmin: boolean }

let cached: Promise<Account> | null = null

/** The signed-in account for public pages (null while loading). One request per page load. */
export function useAccount(): Account | null {
  const [account, setAccount] = useState<Account | null>(null)
  useEffect(() => {
    cached ??= fetch("/api/account/me", { cache: "no-store", credentials: "same-origin" })
      .then((r) => (r.ok ? (r.json() as Promise<Account>) : { signedIn: false as const }))
      .catch(() => ({ signedIn: false as const }))
    let live = true
    cached.then((a) => live && setAccount(a))
    return () => {
      live = false
    }
  }, [])
  return account
}
