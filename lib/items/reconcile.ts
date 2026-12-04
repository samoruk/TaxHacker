export type ReconcileStatus = "ok" | "small" | "mismatch" | "no-items" | "unknown"

export type ReconcileResult = { status: ReconcileStatus; itemsSum: number; gap: number }

const OK_CENTS = 2
const SMALL_CENTS = 100

// gap = itemsSum - total; discount lines are negative totals and count as is
export function reconcileItems(totalCents: number | null, itemTotals: (number | null)[]): ReconcileResult {
  const itemsSum = itemTotals.reduce<number>((sum, total) => sum + (total ?? 0), 0)
  if (itemTotals.length === 0) return { status: "no-items", itemsSum: 0, gap: 0 }
  if (totalCents === null) return { status: "unknown", itemsSum, gap: 0 }
  const gap = itemsSum - totalCents
  if (itemTotals.some((total) => total === null)) return { status: "unknown", itemsSum, gap }
  const size = Math.abs(gap)
  const status = size <= OK_CENTS ? "ok" : size <= SMALL_CENTS ? "small" : "mismatch"
  return { status, itemsSum, gap }
}

// same rounding as the save schemas, so the check matches what gets stored
export function majorToCents(value: unknown): number | null {
  if (typeof value === "string" && value.trim() === "") return null
  const num = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN
  return Number.isFinite(num) ? Math.round(num * 100) : null
}
