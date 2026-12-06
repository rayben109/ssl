"use client"

import { useState } from "react"
import { Check, Copy } from "lucide-react"
import { copyToClipboard } from "@/lib/copy-to-clipboard"

export function CodeBlock({ text, label }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false)

  async function copy() {
    if (await copyToClipboard(text)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  return (
    <div className="overflow-hidden rounded-lg border border-border bg-secondary/40">
      <div className="flex items-center justify-between gap-3 border-b border-border px-3 py-1.5">
        <span className="truncate font-mono text-xs text-muted-foreground">{label ?? "Terminal"}</span>
        <button
          type="button"
          onClick={copy}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
        >
          {copied ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto p-4 text-[13px] leading-relaxed text-foreground">
        <code>{text}</code>
      </pre>
    </div>
  )
}
