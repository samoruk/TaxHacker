import { formatItemAmount } from "@/components/transactions/transaction-items-table"
import { reconcileItems } from "@/lib/items/reconcile"
import { AlertTriangle } from "lucide-react"
import { ReactNode } from "react"

export function ItemsCheck({
  totalCents,
  itemTotals,
  currencyCode,
}: {
  totalCents: number | null
  itemTotals: (number | null)[]
  currencyCode?: string | null
}): ReactNode {
  const check = reconcileItems(totalCents, itemTotals)
  if (check.status === "ok" || check.status === "no-items") return null

  const format = (cents: number) => formatItemAmount(cents, currencyCode)
  let message: string
  if (totalCents === null) {
    message = `Items add up to ${format(check.itemsSum)}, receipt total unknown`
  } else if (check.status === "unknown") {
    message = `Some items have no total, so they can't be checked against the receipt total ${format(totalCents)}`
  } else {
    const direction = check.gap < 0 ? "missing" : "over"
    message = `Items add up to ${format(check.itemsSum)}, receipt total ${format(totalCents)}, ${format(Math.abs(check.gap))} ${direction}`
  }

  return (
    <div
      role="status"
      className="flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-700 dark:bg-amber-950"
    >
      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400" />
      <span>{message}</span>
    </div>
  )
}
