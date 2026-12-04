"use client"

import { reextractItemsAction, replaceItemsAction } from "@/app/(app)/transactions/actions"
import { FormError } from "@/components/forms/error"
import { formatItemAmount } from "@/components/transactions/transaction-items-table"
import { Button } from "@/components/ui/button"
import { majorToCents, reconcileItems, ReconcileResult } from "@/lib/items/reconcile"
import type { ReextractedItems } from "@/lib/reextract-items"
import { cn } from "@/lib/utils"
import { Loader2, Sparkles } from "lucide-react"
import { useRouter } from "next/navigation"
import { ReactNode, useState, useTransition } from "react"

type ListedItem = { name: string; subCategory?: string | null; totalCents: number | null }

function SumLine({
  check,
  totalCents,
  currencyCode,
}: {
  check: ReconcileResult
  totalCents: number | null
  currencyCode?: string | null
}): ReactNode {
  const format = (cents: number) => formatItemAmount(cents, currencyCode)
  const receipt = totalCents === null ? "receipt total unknown" : `receipt total ${format(totalCents)}`
  const gap =
    totalCents !== null && check.status !== "unknown" && check.gap !== 0
      ? `, ${format(Math.abs(check.gap))} ${check.gap < 0 ? "missing" : "over"}`
      : ""
  return (
    <p
      className={cn(
        "text-sm",
        check.status === "ok" ? "text-green-700 dark:text-green-400" : "text-amber-700 dark:text-amber-400"
      )}
    >
      Items add up to {format(check.itemsSum)}, {receipt}
      {gap}
    </p>
  )
}

function ItemList({
  title,
  items,
  check,
  totalCents,
  currencyCode,
}: {
  title: string
  items: ListedItem[]
  check: ReconcileResult
  totalCents: number | null
  currencyCode?: string | null
}): ReactNode {
  return (
    <div className="space-y-2 rounded-md border bg-background p-3">
      <h4 className="text-sm font-semibold">
        {title} ({items.length})
      </h4>
      <SumLine check={check} totalCents={totalCents} currencyCode={currencyCode} />
      <ul className="max-h-80 divide-y overflow-y-auto text-sm">
        {items.map((item, index) => (
          <li key={index} className="flex justify-between gap-2 py-1">
            <span className="min-w-0">
              <span className="block truncate">{item.name}</span>
              {item.subCategory && <span className="block text-xs text-muted-foreground">{item.subCategory}</span>}
            </span>
            <span className="shrink-0 tabular-nums">
              {item.totalCents === null ? "-" : formatItemAmount(item.totalCents, currencyCode)}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function ReextractItems({
  transactionId,
  totalCents,
  currencyCode,
  currentItems,
}: {
  transactionId: string
  totalCents: number | null
  currencyCode?: string | null
  currentItems: ListedItem[]
}): ReactNode {
  const router = useRouter()
  const [result, setResult] = useState<ReextractedItems | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isExtracting, startExtracting] = useTransition()
  const [isSaving, startSaving] = useTransition()

  const currentCheck = reconcileItems(
    totalCents,
    currentItems.map((item) => item.totalCents)
  )
  const prominent = currentCheck.status !== "ok" && currentCheck.status !== "no-items"

  const extract = () => {
    setError(null)
    startExtracting(async () => {
      const response = await reextractItemsAction(transactionId)
      if (response.success && response.data) setResult(response.data)
      else setError(response.error || "Failed to re-extract items")
    })
  }

  const accept = () => {
    if (!result) return
    setError(null)
    startSaving(async () => {
      const response = await replaceItemsAction(transactionId, result.items)
      if (response.success) {
        setResult(null)
        router.refresh()
      } else {
        setError(response.error || "Failed to save the new items")
      }
    })
  }

  return (
    <div className={cn("space-y-3", prominent && "rounded-md border border-amber-300 p-3 dark:border-amber-700")}>
      {!result && (
        <Button
          type="button"
          variant={prominent ? "default" : "ghost"}
          size="sm"
          onClick={extract}
          disabled={isExtracting}
        >
          {isExtracting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          {isExtracting ? "Reading the receipt..." : "Re-extract items with AI"}
        </Button>
      )}

      {result && (
        <>
          <div className="grid gap-3 md:grid-cols-2">
            <ItemList
              title="Current items"
              items={currentItems}
              check={currentCheck}
              totalCents={totalCents}
              currencyCode={currencyCode}
            />
            <ItemList
              title="New items"
              items={result.items.map((item) => ({
                name: item.name,
                subCategory: item.subCategory,
                totalCents: majorToCents(item.total),
              }))}
              check={result.reconcile}
              totalCents={totalCents}
              currencyCode={currencyCode}
            />
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" onClick={accept} disabled={isSaving || result.items.length === 0}>
              {isSaving && <Loader2 className="h-4 w-4 animate-spin" />}
              Accept new items
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => setResult(null)} disabled={isSaving}>
              Discard
            </Button>
          </div>
        </>
      )}

      {error && <FormError>{error}</FormError>}
    </div>
  )
}
