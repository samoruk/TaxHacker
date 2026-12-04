import type { AnalysisOutput } from "@/ai/analyze"
import { aucklandDay } from "@/lib/duplicates/match"
import { majorToCents, reconcileItems, ReconcileResult } from "@/lib/items/reconcile"
import { sanitizeItems } from "@/lib/items/sanitize"

export const COMPARE_FIELDS = ["merchant", "issuedAt", "total", "currencyCode", "itemCount", "itemsCheck"] as const

export type CompareField = (typeof COMPARE_FIELDS)[number]

export const COMPARE_FIELD_LABELS: Record<CompareField, string> = {
  merchant: "Merchant",
  issuedAt: "Date",
  total: "Total",
  currencyCode: "Currency",
  itemCount: "Items",
  itemsCheck: "Items vs total",
}

// saved amounts are cents as stored; item totals come from the item rows or extra.items
export type SavedReceipt = {
  merchant: string | null
  issuedAt: Date | null
  total: number | null
  currencyCode: string | null
  itemTotals: (number | null)[]
}

export type CompareSide = {
  merchant: string | null
  issuedAt: string | null
  totalCents: number | null
  currencyCode: string | null
  itemCount: number
  itemsCheck: ReconcileResult
}

export type CompareSummary = { saved: CompareSide; model: CompareSide; differing: CompareField[] }

function text(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null
  const trimmed = String(value).trim()
  return trimmed ? trimmed : null
}

// a datetime keeps its day; anything else is shown as the model wrote it and counts as different
function modelDay(value: unknown): string | null {
  const raw = text(value)
  return raw?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? raw
}

function savedDay(value: Date | null): string | null {
  return value instanceof Date && !Number.isNaN(value.getTime()) ? aucklandDay(value) : null
}

function sameText(a: string | null, b: string | null): boolean {
  const norm = (value: string | null) => value?.replace(/\s+/g, " ").toLowerCase() ?? null
  return norm(a) === norm(b)
}

function savedSide(saved: SavedReceipt): CompareSide {
  return {
    merchant: text(saved.merchant),
    issuedAt: savedDay(saved.issuedAt),
    totalCents: saved.total,
    currencyCode: text(saved.currencyCode)?.toUpperCase() ?? null,
    itemCount: saved.itemTotals.length,
    itemsCheck: reconcileItems(saved.total, saved.itemTotals),
  }
}

// the model returns major units; they become cents here and nowhere else
function modelSide(output: AnalysisOutput): CompareSide {
  const totalCents = majorToCents(output.total)
  const items = sanitizeItems(output.items)
  return {
    merchant: text(output.merchant),
    issuedAt: modelDay(output.issuedAt),
    totalCents,
    currencyCode: text(output.currencyCode)?.toUpperCase() ?? null,
    itemCount: items.length,
    itemsCheck: reconcileItems(
      totalCents,
      items.map((item) => majorToCents(item.total))
    ),
  }
}

function sameField(field: CompareField, saved: CompareSide, model: CompareSide): boolean {
  switch (field) {
    case "merchant":
      return sameText(saved.merchant, model.merchant)
    case "issuedAt":
      return saved.issuedAt === model.issuedAt
    case "total":
      return saved.totalCents === model.totalCents
    case "currencyCode":
      return saved.currencyCode === model.currencyCode
    case "itemCount":
      return saved.itemCount === model.itemCount
    case "itemsCheck":
      return saved.itemsCheck.status === model.itemsCheck.status
  }
}

export function compareSummary(saved: SavedReceipt, output: AnalysisOutput): CompareSummary {
  const savedValues = savedSide(saved)
  const modelValues = modelSide(output)
  return {
    saved: savedValues,
    model: modelValues,
    differing: COMPARE_FIELDS.filter((field) => !sameField(field, savedValues, modelValues)),
  }
}

// relation rows win once they exist, like the edit form; restored transactions keep items only in extra.items
export function savedItemTotals(rows: { total: number | null }[], extra: unknown): (number | null)[] {
  if (rows.length) return rows.map((row) => row.total)
  const items = extra && typeof extra === "object" ? (extra as Record<string, unknown>).items : undefined
  if (!Array.isArray(items)) return []
  return items.map((item) =>
    item && typeof item === "object" && typeof item.total === "number" && Number.isFinite(item.total)
      ? item.total
      : null
  )
}
