"use client"

import { dismissMergeAction, findDuplicatesWithAIAction, mergeProductsAction } from "@/app/(app)/items/actions"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { productPath } from "@/lib/items/aggregate"
import { MergeSide, MergeSuggestionView } from "@/lib/items/similar"
import Link from "next/link"
import { useEffect, useRef, useState, useTransition } from "react"
import { toast } from "sonner"

const AI_BUSY = "ai"
const ANCHOR = "possible-duplicates"

function reasonLabel({ reason, score }: Pick<MergeSuggestionView, "reason" | "score">): string {
  if (reason === "AI") return "the AI grouped these names"
  return reason === "contains"
    ? "one name contains the other"
    : `similar names (${Math.round(score * 100)}% shared words)`
}

function Side({ label, side }: { label: string; side: MergeSide }): React.ReactElement {
  const details = [
    side.pack,
    side.stores.length ? side.stores.join(", ") : "unknown store",
    `bought ${side.timesBought}×`,
  ].filter(Boolean)
  return (
    <div className="flex min-w-0 items-baseline gap-2">
      <Badge variant="outline" className="shrink-0">
        {label}
      </Badge>
      <div className="min-w-0">
        <Link href={productPath(side.key)} className="font-medium hover:underline break-words">
          {side.name}
        </Link>
        <p className="text-sm text-muted-foreground">{details.join(" · ")}</p>
      </div>
    </div>
  )
}

export function MergeSuggestions({
  suggestions,
  aiRunLabel,
  canAskAI,
}: {
  suggestions: MergeSuggestionView[]
  aiRunLabel: string | null
  canAskAI: boolean
}): React.ReactElement | null {
  const [pending, startTransition] = useTransition()
  const [busy, setBusy] = useState<string | null>(null)
  const detailsRef = useRef<HTMLDetailsElement>(null)

  // the Data health page links here, and a collapsed section would hide what the link promised
  useEffect(() => {
    if (window.location.hash === `#${ANCHOR}` && detailsRef.current) {
      detailsRef.current.open = true
      detailsRef.current.scrollIntoView()
    }
  }, [])

  if (!suggestions.length && !canAskAI) return null

  const askAI = () => {
    if (!confirm("Send your product names to the AI to find more duplicates? This uses AI tokens.")) return
    setBusy(AI_BUSY)
    startTransition(async () => {
      const result = await findDuplicatesWithAIAction()
      if (result.success && result.data) {
        toast.success(`The AI suggested ${result.data.pairs} new pairs (${result.data.tokensUsed} tokens)`)
      } else {
        toast.error(result.error ?? "Failed to find duplicates with AI")
      }
      setBusy(null)
    })
  }

  const merge = (suggestion: MergeSuggestionView, from: MergeSide, into: MergeSide) => {
    setBusy(suggestion.id)
    startTransition(async () => {
      const result = await mergeProductsAction(from.key, into.key)
      if (result.success && result.data) {
        toast.success(`Merged ${result.data.renamed} items into ${into.name}`)
      } else {
        toast.error(result.error ?? "Failed to merge products")
      }
      setBusy(null)
    })
  }

  const dismiss = (suggestion: MergeSuggestionView) => {
    setBusy(suggestion.id)
    startTransition(async () => {
      const result = await dismissMergeAction(suggestion.a.key, suggestion.b.key)
      if (!result.success) toast.error(result.error ?? "Failed to dismiss the suggestion")
      setBusy(null)
    })
  }

  return (
    <details id={ANCHOR} ref={detailsRef} className="mb-8 scroll-mt-4 rounded-md border p-4">
      <summary className="cursor-pointer text-xl font-semibold tracking-tight">
        Possible duplicates ({suggestions.length})
      </summary>
      <p className="mt-2 text-sm text-muted-foreground">
        Merging moves every purchase to the kept name. New receipts can bring the other name back.
      </p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <span className="mr-auto text-sm text-muted-foreground">
          {aiRunLabel ?? "The AI can look for duplicates the name rules miss. It only suggests, nothing is merged."}
        </span>
        <Button size="sm" variant="outline" disabled={pending && busy === AI_BUSY} onClick={askAI}>
          {pending && busy === AI_BUSY ? "Asking AI..." : "Ask AI"}
        </Button>
      </div>
      <ul className="mt-2 divide-y">
        {suggestions.map((suggestion) => {
          const disabled = pending && busy === suggestion.id
          return (
            <li key={suggestion.id} className="flex flex-col gap-2 py-3">
              <div className="grid gap-2 sm:grid-cols-2">
                <Side label="A" side={suggestion.a} />
                <Side label="B" side={suggestion.b} />
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="mr-auto flex items-center gap-2 text-sm text-muted-foreground">
                  {suggestion.reason === "AI" && <Badge variant="secondary">AI</Badge>}
                  {reasonLabel(suggestion)}
                </span>
                <Button size="sm" disabled={disabled} onClick={() => merge(suggestion, suggestion.b, suggestion.a)}>
                  Merge into A
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={disabled}
                  onClick={() => merge(suggestion, suggestion.a, suggestion.b)}
                >
                  Merge into B
                </Button>
                <Button size="sm" variant="ghost" disabled={disabled} onClick={() => dismiss(suggestion)}>
                  Not the same
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
    </details>
  )
}
