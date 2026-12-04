import { aucklandMonth, MonthRange, MonthSpend, StoreSpend } from "@/lib/insights/spend"

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const NICE_STEPS = [1, 2, 5, 10]
const COMPACT_FROM_DOLLARS = 10_000

export const OTHER_STORES_KEY = "__other__"

export type AxisMonth = { month: string; label: string; year: string | null }

export type MonthComparison = { current: MonthSpend; previous: MonthSpend; changePct: number | null }

export type RangePreset = { label: string; range: MonthRange }

export function shiftMonth(month: string, by: number): string {
  const [year, index] = month.split("-").map(Number)
  const total = year * 12 + (index - 1) + by
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, "0")}`
}

export function monthLabel(month: string, withYear = true): string {
  const [year, index] = month.split("-")
  const name = MONTH_NAMES[Number(index) - 1] ?? month
  return withYear ? `${name} ${year}` : name
}

// the year rides under the first column and every January, so a long axis stays readable
export function axisMonths(months: string[]): AxisMonth[] {
  return months.map((month, index) => ({
    month,
    label: monthLabel(month, false),
    year: index === 0 || month.endsWith("-01") ? month.slice(0, 4) : null,
  }))
}

// whole-dollar steps of 1, 2 or 5 times a power of ten, so tick labels never need cents
export function axisTicks(maxCents: number, target = 4): number[] {
  if (!Number.isFinite(maxCents) || maxCents <= 0) return [0]
  const raw = maxCents / 100 / Math.max(target, 1)
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(raw, 1)))
  const step = (NICE_STEPS.find((nice) => nice * magnitude >= raw) ?? 10) * magnitude * 100
  const ticks: number[] = []
  for (let tick = 0; tick < maxCents + step; tick += step) ticks.push(tick)
  return ticks
}

export function formatAxisMoney(cents: number, topCents: number, currency: string): string {
  const compact = topCents / 100 >= COMPACT_FROM_DOLLARS
  try {
    return new Intl.NumberFormat("en-NZ", {
      style: "currency",
      currency,
      notation: compact ? "compact" : "standard",
      maximumFractionDigits: compact ? 1 : 0,
      minimumFractionDigits: 0,
    }).format(cents / 100)
  } catch {
    return String(Math.round(cents / 100))
  }
}

// a non-zero value always shows a sliver, so it never reads as missing
export function barPercent(value: number, max: number): number {
  if (!value || !max) return 0
  return Math.min(100, Math.max(1, (Math.abs(value) / Math.abs(max)) * 100))
}

export function formatChange(pct: number | null): string {
  if (pct === null || !Number.isFinite(pct)) return ""
  const rounded = Math.round(pct)
  if (rounded === 0) return "0%"
  return `${rounded > 0 ? "+" : "−"}${Math.abs(rounded)}%`
}

export function foldStores(stores: StoreSpend[], limit: number): StoreSpend[] {
  if (stores.length <= limit) return stores
  const rest = stores.slice(limit - 1)
  return [
    ...stores.slice(0, limit - 1),
    {
      storeKey: OTHER_STORES_KEY,
      merchant: `${rest.length} other stores`,
      cents: rest.reduce((sum, store) => sum + store.cents, 0),
      receipts: rest.reduce((sum, store) => sum + store.receipts, 0),
    },
  ]
}

export function monthComparison(months: MonthSpend[], now: Date): MonthComparison {
  const current = aucklandMonth(now)
  const previous = shiftMonth(current, -1)
  const find = (month: string) => months.find((entry) => entry.month === month) ?? { month, cents: 0, receipts: 0 }
  const thisMonth = find(current)
  const lastMonth = find(previous)
  return {
    current: thisMonth,
    previous: lastMonth,
    changePct: lastMonth.cents > 0 ? ((thisMonth.cents - lastMonth.cents) / lastMonth.cents) * 100 : null,
  }
}

// presets count back from the newest month with data, not from today, so a quiet month still shows a full window
export function rangePresets(months: string[]): RangePreset[] {
  const last = [...months].sort().at(-1)
  if (!last) return []
  return [
    { label: "All months", range: { from: null, to: null } },
    { label: "Last 3 months", range: { from: shiftMonth(last, -2), to: last } },
    { label: "Last 12 months", range: { from: shiftMonth(last, -11), to: last } },
    { label: last.slice(0, 4), range: { from: `${last.slice(0, 4)}-01`, to: last } },
  ]
}

export function insightsHref(range: MonthRange): string {
  const params = new URLSearchParams()
  if (range.from) params.set("from", range.from)
  if (range.to) params.set("to", range.to)
  const query = params.toString()
  return query ? `/insights?${query}` : "/insights"
}

export function sameRange(a: MonthRange, b: MonthRange): boolean {
  return a.from === b.from && a.to === b.to
}
