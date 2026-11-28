import { aucklandDay } from "@/lib/duplicates/match"
import { isPurchase, itemProductKey, ProductItemRow, ProductSummary, StoreSummary } from "@/lib/items/aggregate"

export type RepeatStatus = "due" | "soon" | "ok" | "lapsed"

export type RepeatStats = {
  days: number
  lastBought: string
  medianGap: number
  nextDue: string
  daysUntilDue: number
  status: RepeatStatus
}

export type RepeatEntry = {
  key: string
  name: string
  stats: RepeatStats
  bestPrice: StoreSummary | null
  cheapest: StoreSummary | null
}

export type RepeatPlan = { upcoming: RepeatEntry[]; lapsed: RepeatEntry[] }

export const MIN_PURCHASE_DAYS = 3
const DUE_WINDOW = 2
const SOON_WINDOW = 7
const LAPSED_GAPS = 3
const DAY_MS = 24 * 60 * 60 * 1000

function dayNumber(instant: Date): number {
  return Date.parse(`${aucklandDay(instant)}T00:00:00Z`) / DAY_MS
}

function isoDay(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10)
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function statusFor(daysUntilDue: number, medianGap: number): RepeatStatus {
  if (-daysUntilDue > LAPSED_GAPS * medianGap) return "lapsed"
  if (daysUntilDue <= DUE_WINDOW) return "due"
  if (daysUntilDue <= SOON_WINDOW) return "soon"
  return "ok"
}

// days are Auckland calendar days, so two shops on one day count once and a late-evening receipt keeps its date
export function repeatStats(purchaseDays: (Date | null)[], today: Date): RepeatStats | null {
  const days = [
    ...new Set(
      purchaseDays.flatMap((day) => (day instanceof Date && !Number.isNaN(day.getTime()) ? [dayNumber(day)] : []))
    ),
  ].sort((a, b) => a - b)
  if (days.length < MIN_PURCHASE_DAYS || Number.isNaN(today.getTime())) return null

  const gaps = days.slice(1).map((day, index) => day - days[index])
  const medianGap = median(gaps)
  const last = days[days.length - 1]
  const nextDue = last + Math.round(medianGap)
  const daysUntilDue = nextDue - dayNumber(today)
  return {
    days: days.length,
    lastBought: isoDay(last),
    medianGap,
    nextDue: isoDay(nextDue),
    daysUntilDue,
    status: statusFor(daysUntilDue, medianGap),
  }
}

export function planRepeatBuys(rows: ProductItemRow[], products: ProductSummary[], today: Date): RepeatPlan {
  const daysByKey = new Map<string, Date[]>()
  for (const row of rows) {
    if (!isPurchase(row) || !row.issuedAt) continue
    const key = itemProductKey(row)
    const days = daysByKey.get(key)
    if (days) days.push(row.issuedAt)
    else daysByKey.set(key, [row.issuedAt])
  }

  const entries = products.flatMap((product) => {
    const stats = repeatStats(daysByKey.get(product.key) ?? [], today)
    return stats
      ? [{ key: product.key, name: product.name, stats, bestPrice: product.bestPrice, cheapest: product.cheapest }]
      : []
  })
  const byName = (a: RepeatEntry, b: RepeatEntry) => a.name.localeCompare(b.name)

  return {
    upcoming: entries
      .filter((entry) => entry.stats.status === "due" || entry.stats.status === "soon")
      .sort((a, b) => a.stats.daysUntilDue - b.stats.daysUntilDue || byName(a, b)),
    lapsed: entries
      .filter((entry) => entry.stats.status === "lapsed")
      .sort((a, b) => b.stats.lastBought.localeCompare(a.stats.lastBought) || byName(a, b)),
  }
}

export function dueLabel(daysUntilDue: number): string {
  if (daysUntilDue === 0) return "due today"
  if (daysUntilDue < 0) return `overdue ${-daysUntilDue} ${-daysUntilDue === 1 ? "day" : "days"}`
  return `due in ${daysUntilDue} ${daysUntilDue === 1 ? "day" : "days"}`
}

export function gapLabel(medianGap: number): string {
  const days = Math.round(medianGap)
  const approx = days === medianGap ? "" : "~"
  return days === 1 && !approx ? "every day" : `every ${approx}${days} days`
}
