import { aucklandDay } from "@/lib/duplicates/match"
import {
  isPurchase,
  itemDisplayName,
  itemProductKey,
  ProductItemRow,
  Spend,
  storeGroups,
  storeKey,
} from "@/lib/items/aggregate"
import { BasePer, pricePerBaseUnit } from "@/lib/items/parse"
import { normalizeSubCategory, SubCategory } from "@/lib/items/sub-categories"

export type SpendTransaction = {
  id: string
  type: string | null
  total: number | null
  currencyCode: string | null
  issuedAt: Date | null
  merchant: string | null
}

export type SpendItem = { transactionId: string; subCategory: string | null; total: number | null }

export type MonthRange = { from: string | null; to: string | null }

export type MonthSpend = { month: string; cents: number; receipts: number }

export type SpendByMonth = { months: MonthSpend[]; otherCurrencies: Spend[] }

export const NOT_ITEMISED = "not itemised"

export type SubCategorySpend = { subCategory: SubCategory | typeof NOT_ITEMISED; cents: number }

export type StoreSpend = { storeKey: string; merchant: string; cents: number; receipts: number }

export type BasketMonth = { month: string; receipts: number; mean: number; median: number }

export type BasketStats = { receipts: number; mean: number; median: number; months: BasketMonth[] }

export type PriceChange = {
  key: string
  name: string
  per: BasePer
  purchases: number
  firstDay: string
  lastDay: string
  firstPrice: number
  lastPrice: number
  changePct: number
}

export type PriceChanges = { changes: PriceChange[]; median: number | null; up: PriceChange[]; down: PriceChange[] }

const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/
const TOP_MOVERS = 5

function sameCurrency(a: string | null | undefined, b: string | null | undefined): boolean {
  return (a ?? "").trim().toUpperCase() === (b ?? "").trim().toUpperCase()
}

function isValidDate(date: Date | null): date is Date {
  return date instanceof Date && !Number.isNaN(date.getTime())
}

export function aucklandMonth(instant: Date): string {
  return aucklandDay(instant).slice(0, 7)
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

type Counted = SpendTransaction & { total: number; issuedAt: Date; month: string }

// expenses dated and priced in the default currency; everything else stays out of the totals
function counted(transactions: SpendTransaction[], currency: string): Counted[] {
  return transactions.flatMap((transaction) =>
    transaction.type === "expense" &&
    typeof transaction.total === "number" &&
    Number.isFinite(transaction.total) &&
    isValidDate(transaction.issuedAt) &&
    sameCurrency(transaction.currencyCode, currency)
      ? [
          {
            ...transaction,
            total: transaction.total,
            issuedAt: transaction.issuedAt,
            month: aucklandMonth(transaction.issuedAt),
          },
        ]
      : []
  )
}

function nextMonth(month: string): string {
  const [year, index] = month.split("-").map(Number)
  return index === 12 ? `${year + 1}-01` : `${year}-${String(index + 1).padStart(2, "0")}`
}

export function monthRange(from: unknown, to: unknown): MonthRange {
  const valid = (value: unknown) => (typeof value === "string" && MONTH.test(value.trim()) ? value.trim() : null)
  const start = valid(from)
  const end = valid(to)
  return start && end && start > end ? { from: end, to: start } : { from: start, to: end }
}

export function inMonthRange<T extends { issuedAt: Date | null }>(rows: T[], range: MonthRange): T[] {
  if (!range.from && !range.to) return rows
  return rows.filter((row) => {
    if (!isValidDate(row.issuedAt)) return false
    const month = aucklandMonth(row.issuedAt)
    return (!range.from || month >= range.from) && (!range.to || month <= range.to)
  })
}

// months without receipts between the first and the last stay in as zero, so the chart axis has no holes
export function spendByMonth(transactions: SpendTransaction[], currency: string): SpendByMonth {
  const byMonth = new Map<string, MonthSpend>()
  for (const { month, total } of counted(transactions, currency)) {
    const entry = byMonth.get(month) ?? { month, cents: 0, receipts: 0 }
    byMonth.set(month, { month, cents: entry.cents + total, receipts: entry.receipts + 1 })
  }
  const keys = [...byMonth.keys()].sort()
  const months: MonthSpend[] = []
  if (keys.length) {
    for (let month = keys[0]; month <= keys[keys.length - 1]; month = nextMonth(month)) {
      months.push(byMonth.get(month) ?? { month, cents: 0, receipts: 0 })
    }
  }

  const other = new Map<string, number>()
  for (const transaction of transactions) {
    if (transaction.type !== "expense" || typeof transaction.total !== "number" || !isValidDate(transaction.issuedAt)) {
      continue
    }
    if (sameCurrency(transaction.currencyCode, currency)) continue
    const code = (transaction.currencyCode ?? "").trim().toUpperCase()
    other.set(code, (other.get(code) ?? 0) + transaction.total)
  }
  const otherCurrencies = [...other.entries()]
    .map(([currencyCode, cents]) => ({ currencyCode, cents }))
    .sort((a, b) => b.cents - a.cents || a.currencyCode.localeCompare(b.currencyCode))
  return { months, otherCurrencies }
}

// the "not itemised" remainder per receipt (negative when items exceed the total) makes the buckets add up to spend
export function spendBySubCategory(
  transactions: SpendTransaction[],
  items: SpendItem[],
  currency: string
): SubCategorySpend[] {
  const itemsOf = new Map<string, SpendItem[]>()
  for (const item of items) {
    const list = itemsOf.get(item.transactionId)
    if (list) list.push(item)
    else itemsOf.set(item.transactionId, [item])
  }

  const buckets = new Map<SubCategorySpend["subCategory"], number>()
  const add = (key: SubCategorySpend["subCategory"], cents: number) => buckets.set(key, (buckets.get(key) ?? 0) + cents)
  for (const transaction of counted(transactions, currency)) {
    let itemised = 0
    for (const item of itemsOf.get(transaction.id) ?? []) {
      if (typeof item.total !== "number" || !Number.isFinite(item.total)) continue
      itemised += item.total
      add(item.total < 0 ? "discount" : (normalizeSubCategory(item.subCategory) ?? "other"), item.total)
    }
    add(NOT_ITEMISED, transaction.total - itemised)
  }
  return [...buckets.entries()]
    .filter(([, cents]) => cents !== 0)
    .map(([subCategory, cents]) => ({ subCategory, cents }))
    .sort((a, b) => b.cents - a.cents || a.subCategory.localeCompare(b.subCategory))
}

export function spendByStore(transactions: SpendTransaction[], currency: string): StoreSpend[] {
  const rows = counted(transactions, currency).sort((a, b) => a.issuedAt.getTime() - b.issuedAt.getTime())
  const groups = storeGroups(rows.map((row) => row.merchant))
  const stores = new Map<string, StoreSpend>()
  const named = new Set<string>()
  for (const row of rows) {
    const own = storeKey(row.merchant)
    const key = groups.get(own) ?? own
    const merchant = (row.merchant ?? "").trim()
    const entry = stores.get(key) ?? { storeKey: key, merchant, cents: 0, receipts: 0 }
    // the chain's own spelling wins over a branch name; otherwise the most recent spelling
    if (own === key) named.add(key)
    stores.set(key, {
      ...entry,
      merchant: own === key || !named.has(key) ? merchant : entry.merchant,
      cents: entry.cents + row.total,
      receipts: entry.receipts + 1,
    })
  }
  return [...stores.values()].sort((a, b) => b.cents - a.cents || a.merchant.localeCompare(b.merchant))
}

export function basketStats(transactions: SpendTransaction[], currency: string): BasketStats {
  const rows = counted(transactions, currency)
  const byMonth = new Map<string, number[]>()
  for (const { month, total } of rows) byMonth.set(month, [...(byMonth.get(month) ?? []), total])
  const stats = (totals: number[]) => ({
    receipts: totals.length,
    mean: totals.length ? Math.round(totals.reduce((sum, total) => sum + total, 0) / totals.length) : 0,
    median: totals.length ? Math.round(median(totals)) : 0,
  })
  const months = [...byMonth.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, totals]) => ({ month, ...stats(totals) }))
  return { ...stats(rows.map((row) => row.total)), months }
}

// prices compare per base unit within one product and dimension; one day's buys are not a change
export function priceChanges(rows: ProductItemRow[], currency: string): PriceChanges {
  const groups = new Map<string, { row: ProductItemRow; time: number; day: string; cents: number; per: BasePer }[]>()
  for (const row of rows) {
    // same rule as getSpendTransactions: only type "expense", so a null type is not a purchase either
    if (row.type !== "expense" || !isPurchase(row) || !isValidDate(row.issuedAt)) continue
    if (!sameCurrency(row.currencyCode, currency)) continue
    const key = itemProductKey(row)
    const price = pricePerBaseUnit(row)
    if (!key || !price) continue
    const id = `${key}|${price.per}`
    const entry = {
      row,
      time: row.issuedAt.getTime(),
      day: aucklandDay(row.issuedAt),
      cents: price.cents,
      per: price.per,
    }
    const group = groups.get(id)
    if (group) group.push(entry)
    else groups.set(id, [entry])
  }

  const changes: PriceChange[] = []
  for (const group of groups.values()) {
    const sorted = group
      .map((entry, index) => ({ entry, index }))
      .sort((a, b) => a.entry.time - b.entry.time || a.index - b.index)
      .map(({ entry }) => entry)
    const first = sorted[0]
    const last = sorted[sorted.length - 1]
    if (first.day === last.day || first.cents <= 0) continue
    changes.push({
      key: itemProductKey(last.row),
      name: itemDisplayName(last.row),
      per: last.per,
      purchases: sorted.length,
      firstDay: first.day,
      lastDay: last.day,
      firstPrice: first.cents,
      lastPrice: last.cents,
      changePct: ((last.cents - first.cents) / first.cents) * 100,
    })
  }
  changes.sort((a, b) => b.changePct - a.changePct || a.name.localeCompare(b.name))
  return {
    changes,
    median: changes.length ? median(changes.map((change) => change.changePct)) : null,
    up: changes.filter((change) => change.changePct > 0).slice(0, TOP_MOVERS),
    down: changes
      .filter((change) => change.changePct < 0)
      .sort((a, b) => a.changePct - b.changePct || a.name.localeCompare(b.name))
      .slice(0, TOP_MOVERS),
  }
}
