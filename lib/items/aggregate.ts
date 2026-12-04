import { aucklandDay } from "@/lib/duplicates/match"
import { PRODUCT_NAME_MAX } from "@/lib/items/enrich"
import {
  BasePer,
  formatPack,
  normalizeProductName,
  pricePerBaseUnit,
  PricePerBaseUnit,
  productKey,
} from "@/lib/items/parse"
import { normalizeSubCategory, SubCategory } from "@/lib/items/sub-categories"

export type ProductItemRow = {
  id: string
  transactionId: string
  name: string
  productName: string | null
  quantity: number | null
  unit: string | null
  unitPrice: number | null
  total: number | null
  packSize: number | null
  packUnit: string | null
  subCategory: string | null
  merchant: string | null
  issuedAt: Date | null
  currencyCode: string | null
  type: string | null
}

export type Spend = { currencyCode: string; cents: number }

export type StoreSummary = {
  storeKey: string
  merchant: string
  currencyCode: string
  per: BasePer | null
  purchases: number
  lastBought: Date | null
  lastPrice: number | null
  minPrice: number | null
  avgPrice: number | null
  lastPackPrice: number | null
  lastPack: string | null
}

export type ProductPack = { packSize: number | null; packUnit: string }

export type ProductSummary = {
  key: string
  name: string
  subCategory: SubCategory | null
  pack: ProductPack | null
  timesBought: number
  distinctDays: number
  lastBought: Date | null
  spent: Spend[]
  stores: StoreSummary[]
  bestPrice: StoreSummary | null
  cheapest: StoreSummary | null
}

export type HistoryEntry = {
  row: ProductItemRow
  pack: string | null
  price: PricePerBaseUnit | null
}

const DIMENSION: Record<string, { per: BasePer; scale: number }> = {
  g: { per: "kg", scale: 1000 },
  ml: { per: "L", scale: 1000 },
  each: { per: "each", scale: 1 },
}

export function itemDisplayName(row: Pick<ProductItemRow, "name" | "productName">): string {
  const stored = (row.productName ?? "").replace(/\s+/g, " ").trim()
  return stored || normalizeProductName(row.name)
}

export function itemProductKey(row: Pick<ProductItemRow, "name" | "productName">): string {
  return productKey(itemDisplayName(row))
}

export function storeKey(merchant: string | null | undefined): string {
  return productKey(merchant)
}

function isWordPrefix(prefix: string[], of: string[]): boolean {
  return prefix.length < of.length && prefix.every((word, index) => of[index] === word)
}

// a chain and its branch ("New World" / "New World Stonefields") are one store only when both names occur
export function storeGroups(merchants: (string | null | undefined)[]): Map<string, string> {
  const keys = [...new Set(merchants.map(storeKey))]
    .filter(Boolean)
    .map((key) => ({ key, words: key.split(" ") }))
    .sort((a, b) => a.words.length - b.words.length || a.key.localeCompare(b.key))
  const groups = new Map<string, string>()
  for (const { key, words } of keys) {
    groups.set(key, keys.find((other) => isWordPrefix(other.words, words))?.key ?? key)
  }
  return groups
}

// a discount or refund line is not a purchase: it would drag prices and spend below what was paid
export function isPurchase(row: Pick<ProductItemRow, "total">): boolean {
  return typeof row.total === "number" && Number.isFinite(row.total) && row.total > 0
}

function isValidDate(date: Date | null): date is Date {
  return date instanceof Date && !Number.isNaN(date.getTime())
}

function time(date: Date | null): number {
  return isValidDate(date) ? date.getTime() : Number.NEGATIVE_INFINITY
}

// oldest first and stable, so the last row seen in a group is its most recent purchase
function byDate<T extends Pick<ProductItemRow, "issuedAt">>(rows: T[]): T[] {
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => time(a.row.issuedAt) - time(b.row.issuedAt) || a.index - b.index)
    .map(({ row }) => row)
}

function packPrice(row: ProductItemRow): number | null {
  if (typeof row.unitPrice === "number" && row.unitPrice > 0) return row.unitPrice
  if (typeof row.total === "number" && typeof row.quantity === "number" && row.quantity > 0) {
    return Math.round(row.total / row.quantity)
  }
  return null
}

function summarizeStore(rows: ProductItemRow[], key: string): StoreSummary {
  const last = rows[rows.length - 1]
  const named = rows.filter((row) => storeKey(row.merchant) === key).pop() ?? last
  const dimension = last.packUnit ? DIMENSION[last.packUnit] : undefined
  const prices: number[] = []
  let pricedTotal = 0
  let pricedBase = 0
  let lastPrice: number | null = null
  for (const row of rows) {
    const price = pricePerBaseUnit(row)
    if (!price) continue
    prices.push(price.cents)
    lastPrice = price.cents
    pricedTotal += row.total ?? 0
    pricedBase += (row.quantity ?? 0) * (row.packSize ?? 0)
  }
  return {
    storeKey: key,
    merchant: (named.merchant ?? "").trim(),
    currencyCode: last.currencyCode ?? "",
    per: dimension?.per ?? null,
    purchases: rows.length,
    lastBought: last.issuedAt,
    lastPrice,
    minPrice: prices.length ? Math.min(...prices) : null,
    // weighted by amount bought, so one small pack does not count as much as a bulk buy
    avgPrice: dimension && pricedBase > 0 ? Math.round((pricedTotal / pricedBase) * dimension.scale) : null,
    lastPackPrice: packPrice(last),
    lastPack: formatPack(last.packSize, last.packUnit),
  }
}

function groupBy<T>(rows: T[], keyOf: (row: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const row of rows) {
    const key = keyOf(row)
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  return groups
}

// most frequent value, ties going to the most recent row (rows are oldest first)
function dominant<T>(values: (T | null)[], keyOf: (value: T) => string): T | null {
  const counts = new Map<string, { value: T; count: number; last: number }>()
  values.forEach((value, index) => {
    if (value === null) return
    const key = keyOf(value)
    const entry = counts.get(key)
    counts.set(key, { value, count: (entry?.count ?? 0) + 1, last: index })
  })
  const [best] = [...counts.values()].sort((a, b) => b.count - a.count || b.last - a.last)
  return best?.value ?? null
}

function rowPack(row: ProductItemRow): ProductPack | null {
  if (!row.packUnit) return null
  const size =
    typeof row.packSize === "number" && Number.isFinite(row.packSize) && row.packSize > 0 ? row.packSize : null
  return { packSize: size, packUnit: row.packUnit }
}

// comparisons stay within one currency and one pack dimension, the one the product is mostly priced in;
// "cheapest" needs a second comparable store, a sole store only has the best price
function priceLeaders(stores: StoreSummary[]): Pick<ProductSummary, "bestPrice" | "cheapest"> {
  const priced = stores.filter((store) => store.lastPrice !== null && store.per !== null)
  if (!priced.length) return { bestPrice: null, cheapest: null }
  const weight = new Map<string, number>()
  for (const store of priced) {
    const key = `${store.currencyCode}|${store.per}`
    weight.set(key, (weight.get(key) ?? 0) + store.purchases)
  }
  const [dominant] = [...weight.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]
  const comparable = priced
    .filter((store) => `${store.currencyCode}|${store.per}` === dominant)
    .sort((a, b) => (a.lastPrice ?? 0) - (b.lastPrice ?? 0) || time(b.lastBought) - time(a.lastBought))
  const bestPrice = comparable[0] ?? null
  return { bestPrice, cheapest: comparable.length >= 2 ? bestPrice : null }
}

function summarizeProduct(
  key: string,
  rows: ProductItemRow[],
  storeOf: (row: ProductItemRow) => string
): ProductSummary {
  const last = rows[rows.length - 1]
  const days = new Set(rows.flatMap((row) => (isValidDate(row.issuedAt) ? [aucklandDay(row.issuedAt)] : [])))

  const spentBy = new Map<string, number>()
  for (const row of rows) {
    const currency = row.currencyCode ?? ""
    spentBy.set(currency, (spentBy.get(currency) ?? 0) + (row.total ?? 0))
  }

  const byStore = groupBy(
    rows,
    (row) => `${storeOf(row)}|${row.currencyCode ?? ""}|${(row.packUnit && DIMENSION[row.packUnit]?.per) ?? ""}`
  )
  const stores = [...byStore.values()]
    .map((group) => summarizeStore(group, storeOf(group[0])))
    .sort((a, b) => b.purchases - a.purchases || a.merchant.localeCompare(b.merchant))

  return {
    key,
    name: itemDisplayName(last),
    subCategory: dominant(
      rows.map((row) => normalizeSubCategory(row.subCategory)),
      (value) => value
    ),
    pack: dominant(rows.map(rowPack), (pack) => `${pack.packUnit}|${pack.packSize ?? ""}`),
    timesBought: rows.length,
    distinctDays: days.size,
    lastBought: last.issuedAt,
    spent: [...spentBy.entries()]
      .map(([currencyCode, cents]) => ({ currencyCode, cents }))
      .sort((a, b) => b.cents - a.cents || a.currencyCode.localeCompare(b.currencyCode)),
    stores,
    ...priceLeaders(stores),
  }
}

export function aggregateProducts(rows: ProductItemRow[]): ProductSummary[] {
  const stores = storeGroups(rows.map((row) => row.merchant))
  const storeOf = (row: ProductItemRow) => {
    const key = storeKey(row.merchant)
    return stores.get(key) ?? key
  }
  const groups = groupBy(byDate(rows.filter(isPurchase)), itemProductKey)
  groups.delete("")
  return [...groups.entries()].map(([key, group]) => summarizeProduct(key, group, storeOf))
}

// one display name per purchase line, newest first; knownProductsSentence dedupes and caps
export function recentProductNames(rows: ProductItemRow[]): string[] {
  return byDate(rows.filter(isPurchase)).reverse().map(itemDisplayName).filter(Boolean)
}

function spentIn(product: ProductSummary, currency: string): number {
  return product.spent.find((spend) => spend.currencyCode === currency)?.cents ?? 0
}

export function sortProductsBySpend(products: ProductSummary[], currency: string): ProductSummary[] {
  return [...products].sort(
    (a, b) =>
      spentIn(b, currency) - spentIn(a, currency) ||
      (b.spent[0]?.cents ?? 0) - (a.spent[0]?.cents ?? 0) ||
      a.name.localeCompare(b.name)
  )
}

export function filterProducts(products: ProductSummary[], query: string): ProductSummary[] {
  const needle = productKey(query)
  if (!needle) return products
  return products.filter((product) => product.key.includes(needle) || productKey(product.name).includes(needle))
}

export function productHistory(rows: ProductItemRow[], key: string): HistoryEntry[] {
  return byDate(rows.filter((row) => isPurchase(row) && itemProductKey(row) === key))
    .reverse()
    .map((row) => ({ row, pack: formatPack(row.packSize, row.packUnit), price: pricePerBaseUnit(row) }))
}

// base64url never yields "." or ".." and needs no percent-encoding, so the router cannot decode it a second time
export function encodeProductSegment(key: string): string {
  let binary = ""
  for (const byte of new TextEncoder().encode(key.normalize("NFC"))) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

export function decodeProductSegment(segment: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) return null
  try {
    const binary = atob(segment.replace(/-/g, "+").replace(/_/g, "/"))
    const key = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(binary, (char) => char.charCodeAt(0)))
    // only the canonical spelling resolves, so one product has exactly one URL
    return encodeProductSegment(key) === segment ? key : null
  } catch {
    return null
  }
}

export function resolveProductKey(param: string, keys: Iterable<string>): string | null {
  const key = decodeProductSegment(param)
  return key !== null && new Set(keys).has(key) ? key : null
}

export function productPath(key: string): string {
  return `/items/${encodeProductSegment(key)}`
}

export type RenameRow = Pick<ProductItemRow, "id" | "name" | "productName" | "issuedAt">

export type RenamePlan =
  | { ok: true; ids: string[]; productName: string; productKey: string; merged: boolean }
  | { ok: false; error: string }

export function planRename(
  rows: RenameRow[],
  fromKey: string,
  newName: string,
  { requireExisting = false }: { requireExisting?: boolean } = {}
): RenamePlan {
  const cleaned = newName.replace(/\s+/g, " ").trim()
  if (!cleaned) return { ok: false, error: "Enter a product name" }
  if (cleaned.length > PRODUCT_NAME_MAX) {
    return { ok: false, error: `Product names are at most ${PRODUCT_NAME_MAX} characters` }
  }

  const ids = rows.filter((row) => itemProductKey(row) === fromKey).map((row) => row.id)
  if (!ids.length) return { ok: false, error: "Product not found" }

  const targetKey = productKey(cleaned)
  // renaming onto another product's name merges into it and takes its spelling, so the two groups become one
  const target = targetKey === fromKey ? [] : byDate(rows.filter((row) => itemProductKey(row) === targetKey))
  // a merge from a stale suggestion must fail rather than silently rename onto a name that is gone
  if (requireExisting && !target.length) return { ok: false, error: "Product no longer exists" }
  const productName = target.length ? itemDisplayName(target[target.length - 1]) : cleaned
  return { ok: true, ids, productName, productKey: targetKey, merged: target.length > 0 }
}

export function formatMoney(cents: number | null | undefined, currency: string | null | undefined): string {
  if (typeof cents !== "number" || !Number.isFinite(cents)) return ""
  if (!currency) return (cents / 100).toFixed(2)
  try {
    return new Intl.NumberFormat("en-NZ", { style: "currency", currency, minimumFractionDigits: 2 }).format(cents / 100)
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`
  }
}

export function formatUnitPrice(
  cents: number | null | undefined,
  per: BasePer | null | undefined,
  currency: string | null | undefined
): string {
  const money = formatMoney(cents, currency)
  return money && per ? `${money}/${per}` : ""
}
