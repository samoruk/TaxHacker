import { isFutureDay, isTooOld } from "@/lib/dates/check-issued-at"
import { aucklandDay } from "@/lib/duplicates/match"
import { orphanFileIds } from "@/lib/files/hash-holder"
import { aggregateProducts, ProductItemRow, storeGroups, storeKey } from "@/lib/items/aggregate"
import { combineSuggestions, MERGE_AI_SUGGESTIONS_SETTING, parseAISuggestions } from "@/lib/items/ai-groups"
import { ItemSum, transactionIdsWithStatus } from "@/lib/items/reconcile"
import { MERGE_DISMISSED_SETTING, parseDismissed, suggestMerges } from "@/lib/items/similar"
import { normalizeSubCategory } from "@/lib/items/sub-categories"

export type HealthCheckId =
  | "mismatch"
  | "orphan-files"
  | "odd-dates"
  | "unsorted-waiting"
  | "small-gap"
  | "merchant-variants"
  | "duplicates"
  | "other-items"
  | "missing-unit-price"

export type HealthLevel = "problem" | "info"

export type HealthLink = { label: string; href: string }

export type HealthDetail = { label: string; href?: string; note?: string; links?: HealthLink[] }

// href is null when only the detail rows lead to the fix
export type HealthCheck = {
  id: HealthCheckId
  title: string
  description: string
  count: number
  level: HealthLevel
  href: string | null
  details?: HealthDetail[]
}

export type HealthTransaction = {
  id: string
  total: number | null
  merchant: string | null
  issuedAt: Date | null
  createdAt: Date
  files: unknown
}

export type HealthFile = { id: string; filename: string; isReviewed: boolean; createdAt: Date }

export type HealthItem = Pick<ProductItemRow, "quantity" | "unitPrice" | "total" | "subCategory">

export type ProblemData = { transactions: HealthTransaction[]; sums: ItemSum[]; files: HealthFile[] }

export type InfoData = {
  transactions: HealthTransaction[]
  sums: ItemSum[]
  rows: ProductItemRow[]
  settings: Record<string, string | null | undefined>
}

export const UNSORTED_WAITING_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000

function byNewest<T extends { createdAt: Date }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
}

function byOldest<T extends { createdAt: Date }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
}

function transactionLabel(transaction: Pick<HealthTransaction, "merchant" | "issuedAt">): string {
  const merchant = transaction.merchant?.trim() || "No merchant"
  return transaction.issuedAt ? `${merchant} · ${aucklandDay(transaction.issuedAt)}` : merchant
}

export function mismatchCheck(transactions: HealthTransaction[], sums: ItemSum[]): HealthCheck {
  return {
    id: "mismatch",
    title: "Items don't add up",
    description: "Receipts whose line items differ from the total by more than $1.",
    count: transactionIdsWithStatus(transactions, sums, "mismatch").length,
    level: "problem",
    href: "/transactions?itemsCheck=mismatch",
  }
}

export function smallGapCheck(transactions: HealthTransaction[], sums: ItemSum[]): HealthCheck {
  return {
    id: "small-gap",
    title: "Items off by a little",
    description: "Receipts whose line items differ from the total by a few cents up to $1.",
    count: transactionIdsWithStatus(transactions, sums, "small").length,
    level: "info",
    href: "/transactions?itemsCheck=small",
  }
}

export function orphanFilesCheck(files: HealthFile[], transactions: HealthTransaction[], now: Date): HealthCheck {
  const orphans = orphanFileIds(
    files,
    transactions.map((transaction) => transaction.files),
    now
  )
  const listed = byNewest(files.filter((file) => orphans.has(file.id)))
  return {
    id: "orphan-files",
    title: "Files without a transaction",
    description: "Reviewed files that no transaction lists; they are kept but not shown anywhere.",
    count: listed.length,
    level: "problem",
    href: null,
    details: listed.map((file) => ({
      label: file.filename,
      href: `/files/preview/${file.id}`,
      note: `added ${aucklandDay(file.createdAt)}`,
    })),
  }
}

// swapped day and month are flagged at analysis time; here only dates no swap could explain are listed
export function oddDatesCheck(transactions: HealthTransaction[]): HealthCheck {
  const odd = byNewest(transactions).flatMap((transaction) => {
    if (!transaction.issuedAt) return []
    const note = isFutureDay(transaction.issuedAt, transaction.createdAt)
      ? "after the day it was added"
      : isTooOld(transaction.issuedAt, transaction.createdAt)
        ? "more than 3 years before the day it was added"
        : null
    return note ? [{ label: transactionLabel(transaction), href: `/transactions/${transaction.id}`, note }] : []
  })
  return {
    id: "odd-dates",
    title: "Odd dates",
    description: "Receipts dated after the day they were added, or more than 3 years before it.",
    count: odd.length,
    level: "problem",
    href: null,
    details: odd,
  }
}

export function unsortedWaitingCheck(files: HealthFile[], now: Date): HealthCheck {
  const cutoff = now.getTime() - UNSORTED_WAITING_DAYS * DAY_MS
  const waiting = byOldest(files.filter((file) => !file.isReviewed && file.createdAt.getTime() <= cutoff))
  return {
    id: "unsorted-waiting",
    title: "Waiting in Unsorted",
    description: `Files uploaded more than ${UNSORTED_WAITING_DAYS} days ago that are still not analysed or saved.`,
    count: waiting.length,
    level: "problem",
    href: "/unsorted",
    details: waiting.map((file) => ({ label: file.filename, note: `uploaded ${aucklandDay(file.createdAt)}` })),
  }
}

function collapseSpaces(value: string): string {
  return value.replace(/\s+/g, " ").trim()
}

function timesUsed(entries: [string, number][]): number {
  return entries.reduce((sum, [, count]) => sum + count, 0)
}

export function merchantVariantsCheck(merchants: (string | null | undefined)[]): HealthCheck {
  const groups = storeGroups(merchants)
  const spellings = new Map<string, Map<string, number>>()
  for (const merchant of merchants) {
    const spelling = collapseSpaces(merchant ?? "")
    if (!spelling) continue
    const key = storeKey(spelling)
    const group = groups.get(key) ?? key
    const counts = spellings.get(group) ?? new Map<string, number>()
    counts.set(spelling, (counts.get(spelling) ?? 0) + 1)
    spellings.set(group, counts)
  }
  const variants = [...spellings.values()]
    .filter((counts) => counts.size > 1)
    .map((counts) => [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])))
    .sort((a, b) => timesUsed(b) - timesUsed(a) || a[0][0].localeCompare(b[0][0]))
  return {
    id: "merchant-variants",
    title: "Merchant spellings",
    description: "Stores saved under more than one spelling.",
    count: variants.length,
    level: "info",
    href: null,
    details: variants.map((entries) => ({
      label: entries[0][0],
      note: `${entries.length} spellings`,
      links: entries.map(([spelling, count]) => ({
        label: `${spelling} (${count})`,
        href: `/transactions?search=${encodeURIComponent(spelling)}`,
      })),
    })),
  }
}

export function duplicatesCheck(rows: ProductItemRow[], settings: InfoData["settings"]): HealthCheck {
  const products = aggregateProducts(rows)
  const dismissed = parseDismissed(settings[MERGE_DISMISSED_SETTING])
  const ai = parseAISuggestions(settings[MERGE_AI_SUGGESTIONS_SETTING])?.pairs ?? []
  const suggestions = combineSuggestions(suggestMerges(products, dismissed), ai, dismissed)
  const fromAI = suggestions.filter((suggestion) => suggestion.reason === "AI").length
  return {
    id: "duplicates",
    title: "Possible duplicate items",
    description: `Item names that may be the same product: ${suggestions.length - fromAI} by name, ${fromAI} from Ask AI.`,
    count: suggestions.length,
    level: "info",
    href: "/items#possible-duplicates",
  }
}

export function otherItemsCheck(items: HealthItem[]): HealthCheck {
  return {
    id: "other-items",
    title: 'Items in "other"',
    description: 'Line items whose sub-category is "other".',
    count: items.filter((item) => normalizeSubCategory(item.subCategory) === "other").length,
    level: "info",
    href: "/items",
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

export function missingUnitPriceCheck(items: HealthItem[]): HealthCheck {
  return {
    id: "missing-unit-price",
    title: "Items without a unit price",
    description: "Line items with a total and quantity but no unit price; Rebuild item data fills them in.",
    count: items.filter(
      (item) =>
        item.unitPrice === null && isFiniteNumber(item.total) && isFiniteNumber(item.quantity) && item.quantity > 0
    ).length,
    level: "info",
    href: "/settings/backups",
  }
}

export function problemChecks({ transactions, sums, files }: ProblemData, now: Date): HealthCheck[] {
  return [
    mismatchCheck(transactions, sums),
    orphanFilesCheck(files, transactions, now),
    oddDatesCheck(transactions),
    unsortedWaitingCheck(files, now),
  ]
}

export function infoChecks({ transactions, sums, rows, settings }: InfoData): HealthCheck[] {
  return [
    smallGapCheck(transactions, sums),
    merchantVariantsCheck(transactions.map((transaction) => transaction.merchant)),
    duplicatesCheck(rows, settings),
    otherItemsCheck(rows),
    missingUnitPriceCheck(rows),
  ]
}

export function healthProblemCount(checks: HealthCheck[]): number {
  return checks.reduce((sum, check) => sum + (check.level === "problem" ? check.count : 0), 0)
}
