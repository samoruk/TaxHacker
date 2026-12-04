"use client"

import { compareModelAction } from "@/app/(app)/transactions/actions"
import { FormError } from "@/components/forms/error"
import { formatItemAmount } from "@/components/transactions/transaction-items-table"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { CompareModelOption, llmProviderName } from "@/ai/llm-defaults"
import { COMPARE_FIELD_LABELS, COMPARE_FIELDS, CompareField, CompareSide } from "@/lib/ai-usage/compare"
import { formatTokens, formatUsd } from "@/lib/ai-usage/summary"
import type { ReconcileResult } from "@/lib/items/reconcile"
import type { ComparedModel } from "@/lib/compare-models"
import { cn } from "@/lib/utils"
import { GitCompareArrows, Loader2 } from "lucide-react"
import { ReactNode, useState, useTransition } from "react"

const CHECK_LABELS: Record<ReconcileResult["status"], string> = {
  ok: "adds up",
  small: "small gap",
  mismatch: "does not add up",
  "no-items": "no items",
  unknown: "cannot tell",
}

function checkText(check: ReconcileResult, currencyCode: string | null): string {
  const label = CHECK_LABELS[check.status]
  if ((check.status !== "small" && check.status !== "mismatch") || check.gap === 0) return label
  return `${label}, ${formatItemAmount(Math.abs(check.gap), currencyCode)} ${check.gap < 0 ? "missing" : "over"}`
}

function valueText(field: CompareField, side: CompareSide, currencyCode: string | null): string {
  switch (field) {
    case "merchant":
      return side.merchant ?? "–"
    case "issuedAt":
      return side.issuedAt ?? "–"
    case "total":
      return side.totalCents === null ? "–" : formatItemAmount(side.totalCents, side.currencyCode ?? currencyCode)
    case "currencyCode":
      return side.currencyCode ?? "–"
    case "itemCount":
      return String(side.itemCount)
    case "itemsCheck":
      return checkText(side.itemsCheck, side.currencyCode ?? currencyCode)
  }
}

function UsageLine({ result }: { result: ComparedModel }): ReactNode {
  const { usage } = result
  const cached = usage.cacheReadTokens + usage.cacheWriteTokens
  return (
    <p className="text-xs text-muted-foreground tabular-nums">
      {formatTokens(result.tokensUsed)} tokens ({formatTokens(usage.inputTokens)} in, {formatTokens(usage.outputTokens)}{" "}
      out{cached > 0 ? `, ${formatTokens(cached)} cache` : ""}) ·{" "}
      {result.costMicroUsd === null ? "no price set for this model" : formatUsd(result.costMicroUsd)}
    </p>
  )
}

function optionKey(option: CompareModelOption): string {
  return `${option.provider}:${option.model}`
}

export function CompareModels({
  transactionId,
  currencyCode,
  options,
}: {
  transactionId: string
  currencyCode: string | null
  options: CompareModelOption[]
}): ReactNode {
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState(options[0] ? optionKey(options[0]) : "")
  const [result, setResult] = useState<ComparedModel | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isComparing, startComparing] = useTransition()

  if (options.length === 0) return null

  const chosen = options.find((option) => optionKey(option) === selected) ?? options[0]

  const compare = () => {
    const message =
      `Read this receipt again with ${chosen.model}? It is one paid AI call; ` +
      "the result is only shown here and nothing on the transaction changes."
    if (!confirm(message)) return
    setError(null)
    setResult(null)
    startComparing(async () => {
      const response = await compareModelAction(transactionId, chosen.model)
      if (response.success && response.data) setResult(response.data)
      else setError(response.error || "Failed to compare models")
    })
  }

  const close = () => {
    setOpen(false)
    setResult(null)
    setError(null)
  }

  if (!open) {
    return (
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)}>
        <GitCompareArrows className="h-4 w-4" />
        Compare models
      </Button>
    )
  }

  return (
    <div className="space-y-3 rounded-md border bg-background p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Select value={selected} onValueChange={setSelected} disabled={isComparing}>
          <SelectTrigger className="w-[260px]">
            <SelectValue placeholder="Pick a model" />
          </SelectTrigger>
          <SelectContent>
            {options.map((option) => (
              <SelectItem key={optionKey(option)} value={optionKey(option)}>
                {option.model} <span className="text-muted-foreground">({llmProviderName(option.provider)})</span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="button" size="sm" onClick={compare} disabled={isComparing}>
          {isComparing ? <Loader2 className="h-4 w-4 animate-spin" /> : <GitCompareArrows className="h-4 w-4" />}
          {isComparing ? "Reading the receipt..." : "Compare"}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={close} disabled={isComparing}>
          Close
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Reads the receipt with the Analyze prompt and shows the answer beside what is saved. Costs one AI call.
      </p>

      {result && (
        <div className="space-y-2">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-32" />
                <TableHead>Saved</TableHead>
                <TableHead>{result.model}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {COMPARE_FIELDS.map((field) => {
                const differs = result.summary.differing.includes(field)
                return (
                  <TableRow key={field} className={cn(differs && "bg-amber-50 dark:bg-amber-950/40")}>
                    <TableCell className="text-muted-foreground">{COMPARE_FIELD_LABELS[field]}</TableCell>
                    <TableCell className="tabular-nums">
                      {valueText(field, result.summary.saved, currencyCode)}
                    </TableCell>
                    <TableCell
                      className={cn("tabular-nums", differs && "font-medium text-amber-700 dark:text-amber-400")}
                    >
                      {valueText(field, result.summary.model, currencyCode)}
                    </TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
          <p className="text-sm">
            {result.summary.differing.length === 0
              ? "The model agrees with the saved receipt."
              : `${result.summary.differing.length} of ${COMPARE_FIELDS.length} differ: ` +
                result.summary.differing.map((field) => COMPARE_FIELD_LABELS[field].toLowerCase()).join(", ")}
          </p>
          <UsageLine result={result} />
        </div>
      )}

      {error && <FormError>{error}</FormError>}
    </div>
  )
}
