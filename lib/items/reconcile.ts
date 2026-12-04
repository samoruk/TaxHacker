export type ReconcileStatus = "ok" | "small" | "mismatch" | "no-items" | "unknown"

export type ReconcileResult = { status: ReconcileStatus; itemsSum: number; gap: number }

export type ItemSum = { transactionId: string; count: number; sum: number; nullTotals: number }

const OK_CENTS = 2
const SMALL_CENTS = 100

function reconcileSum(totalCents: number | null, count: number, itemsSum: number, nullTotals: number): ReconcileResult {
  if (count === 0) return { status: "no-items", itemsSum: 0, gap: 0 }
  if (totalCents === null) return { status: "unknown", itemsSum, gap: 0 }
  const gap = itemsSum - totalCents
  if (nullTotals > 0) return { status: "unknown", itemsSum, gap }
  const size = Math.abs(gap)
  const status = size <= OK_CENTS ? "ok" : size <= SMALL_CENTS ? "small" : "mismatch"
  return { status, itemsSum, gap }
}

// gap = itemsSum - total; discount lines are negative totals and count as is
export function reconcileItems(totalCents: number | null, itemTotals: (number | null)[]): ReconcileResult {
  const itemsSum = itemTotals.reduce<number>((sum, total) => sum + (total ?? 0), 0)
  const nullTotals = itemTotals.filter((total) => total === null).length
  return reconcileSum(totalCents, itemTotals.length, itemsSum, nullTotals)
}

export const ITEMS_CHECKS = ["mismatch", "small"] as const
export type ItemsCheck = (typeof ITEMS_CHECKS)[number]

export function isItemsCheck(value: unknown): value is ItemsCheck {
  return ITEMS_CHECKS.some((check) => check === value)
}

// only item rows count: a transaction without a sums entry has no items and is never listed
export function transactionIdsWithStatus(
  transactions: { id: string; total: number | null }[],
  sums: ItemSum[],
  status: ItemsCheck
): string[] {
  const byId = new Map(sums.map((sum) => [sum.transactionId, sum]))
  return transactions
    .filter((transaction) => {
      const sum = byId.get(transaction.id)
      if (!sum) return false
      return reconcileSum(transaction.total, sum.count, sum.sum, sum.nullTotals).status === status
    })
    .map((transaction) => transaction.id)
}

export function mismatchedTransactionIds(
  transactions: { id: string; total: number | null }[],
  sums: ItemSum[]
): string[] {
  return transactionIdsWithStatus(transactions, sums, "mismatch")
}

// same rounding as the save schemas, so the check matches what gets stored
export function majorToCents(value: unknown): number | null {
  if (typeof value === "string" && value.trim() === "") return null
  const num = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN
  return Number.isFinite(num) ? Math.round(num * 100) : null
}
