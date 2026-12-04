import { stripDateSuffix } from "@/ai/pricing"
import { AI_USAGE_KINDS, AiUsageKind } from "@/lib/ai-usage/row"
import { shiftMonth } from "@/lib/insights/format"
import { aucklandMonth, MonthRange } from "@/lib/insights/spend"

export type UsageSummaryRow = {
  createdAt: Date
  kind: string
  model: string
  ok: boolean
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  costMicroUsd: number | null
}

export type UsageTotals = {
  calls: number
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  tokens: number
  costMicroUsd: number
  unpriced: number
}

export type MonthUsage = UsageTotals & { month: string }

export type KindUsage = UsageTotals & { kind: AiUsageKind }

export type ModelAnalysisCost = {
  model: string
  calls: number
  meanTokens: number
  meanCostMicroUsd: number | null
  priced: number
}

export const AI_USAGE_KIND_LABELS: Record<AiUsageKind, string> = {
  analyze: "Analyze",
  reextract: "Re-extract",
  group: "Ask AI",
  compare: "Compare models",
}

const ANALYSIS_KINDS = new Set<string>(["analyze", "compare"])

function emptyTotals(): UsageTotals {
  return {
    calls: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    tokens: 0,
    costMicroUsd: 0,
    unpriced: 0,
  }
}

function rowTokens(row: UsageSummaryRow): number {
  return row.inputTokens + row.outputTokens + row.cacheReadTokens + row.cacheWriteTokens
}

function addRow(totals: UsageTotals, row: UsageSummaryRow): UsageTotals {
  return {
    calls: totals.calls + 1,
    inputTokens: totals.inputTokens + row.inputTokens,
    outputTokens: totals.outputTokens + row.outputTokens,
    cacheReadTokens: totals.cacheReadTokens + row.cacheReadTokens,
    cacheWriteTokens: totals.cacheWriteTokens + row.cacheWriteTokens,
    tokens: totals.tokens + rowTokens(row),
    costMicroUsd: totals.costMicroUsd + (row.costMicroUsd ?? 0),
    unpriced: totals.unpriced + (row.costMicroUsd === null ? 1 : 0),
  }
}

export function usageTotals(rows: UsageSummaryRow[]): UsageTotals {
  return rows.reduce(addRow, emptyTotals())
}

// share of the prompt served from the cache; output tokens are never cached, so they stay out of it
export function cacheReadShare(totals: UsageTotals): number | null {
  const prompt = totals.inputTokens + totals.cacheReadTokens + totals.cacheWriteTokens
  return prompt > 0 ? totals.cacheReadTokens / prompt : null
}

export function recentMonths(now: Date, count: number): string[] {
  const current = aucklandMonth(now)
  return Array.from({ length: Math.max(count, 0) }, (_, index) => shiftMonth(current, -index))
}

// with months given the result has exactly those, zero-filled; otherwise every month with calls, newest first
export function usageByMonth(rows: UsageSummaryRow[], months?: string[]): MonthUsage[] {
  const byMonth = new Map<string, UsageTotals>()
  for (const row of rows) {
    const month = aucklandMonth(row.createdAt)
    byMonth.set(month, addRow(byMonth.get(month) ?? emptyTotals(), row))
  }
  const keys = months ?? [...byMonth.keys()].sort().reverse()
  return keys.map((month) => ({ month, ...(byMonth.get(month) ?? emptyTotals()) }))
}

export function usageByKind(rows: UsageSummaryRow[], month: string): KindUsage[] {
  return AI_USAGE_KINDS.map((kind) => ({
    kind,
    ...usageTotals(rows.filter((row) => row.kind === kind && aucklandMonth(row.createdAt) === month)),
  }))
}

// failed calls are left out so a refusal or truncated answer does not skew what a normal analysis costs
export function costPerAnalysis(rows: UsageSummaryRow[]): ModelAnalysisCost[] {
  const byModel = new Map<string, UsageSummaryRow[]>()
  for (const row of rows) {
    if (!row.ok || !ANALYSIS_KINDS.has(row.kind)) continue
    const model = stripDateSuffix(row.model.trim())
    byModel.set(model, [...(byModel.get(model) ?? []), row])
  }
  return [...byModel.entries()]
    .map(([model, calls]) => {
      const priced = calls.flatMap((row) => (row.costMicroUsd === null ? [] : [row.costMicroUsd]))
      return {
        model,
        calls: calls.length,
        meanTokens: Math.round(calls.reduce((sum, row) => sum + rowTokens(row), 0) / calls.length),
        meanCostMicroUsd: priced.length
          ? Math.round(priced.reduce((sum, cost) => sum + cost, 0) / priced.length)
          : null,
        priced: priced.length,
      }
    })
    .sort((a, b) => b.calls - a.calls || a.model.localeCompare(b.model))
}

export function rowsInRange<T extends UsageSummaryRow>(rows: T[], range: MonthRange): T[] {
  return rows.filter((row) => {
    const month = aucklandMonth(row.createdAt)
    return (!range.from || month >= range.from) && (!range.to || month <= range.to)
  })
}

export function usageInRange(rows: UsageSummaryRow[], range: MonthRange): UsageTotals {
  return usageTotals(rowsInRange(rows, range))
}

const MICRO_PER_CENT = 10_000

// receipts cost fractions of a cent to a few cents, so sub-cent amounts keep four decimals
export function formatUsd(microUsd: number): string {
  const dollars = microUsd / 1_000_000
  const digits = microUsd !== 0 && Math.abs(microUsd) < MICRO_PER_CENT ? 4 : 2
  return new Intl.NumberFormat("en-NZ", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(dollars)
}

export function formatTokens(tokens: number): string {
  return new Intl.NumberFormat("en-NZ").format(tokens)
}

export function formatShare(share: number | null): string {
  return share === null ? "–" : `${Math.round(share * 100)}%`
}
