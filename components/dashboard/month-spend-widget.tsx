import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Budget, hasSubCategoryBudget, MonthPace, monthPace, PACE_LABELS, subCategoryPaces } from "@/lib/budget/budget"
import { formatChange, monthComparison, monthLabel } from "@/lib/insights/format"
import { spendByMonth } from "@/lib/insights/spend"
import { formatMoney } from "@/lib/items/aggregate"
import { cn } from "@/lib/utils"
import { getSpendTransactions } from "@/models/stats"
import { getProductItemRows } from "@/models/transaction-items"
import { CircleCheck, TrendingUp, TriangleAlert } from "lucide-react"
import Link from "next/link"

function receipts(count: number): string {
  return `${count} receipt${count === 1 ? "" : "s"}`
}

const STATUS_STYLES: Record<MonthPace["status"], { fill: string; track: string; text: string }> = {
  under: { fill: "bg-chart-2", track: "bg-chart-2/20", text: "text-muted-foreground" },
  "on-pace": { fill: "bg-chart-2", track: "bg-chart-2/20", text: "text-muted-foreground" },
  "over-pace": { fill: "bg-amber-500", track: "bg-amber-500/20", text: "text-amber-600 dark:text-amber-400" },
  over: { fill: "bg-red-500", track: "bg-red-500/20", text: "text-red-600 dark:text-red-400" },
}

function percent(part: number, whole: number): number {
  return whole > 0 ? Math.min(100, Math.max(0, (part / whole) * 100)) : 0
}

function PaceMeter({ pace, label, thin }: { pace: MonthPace; label: string; thin?: boolean }): React.ReactElement {
  const style = STATUS_STYLES[pace.status]
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={pace.budget}
      aria-valuenow={Math.min(pace.spent, pace.budget)}
      className={cn("relative w-full rounded-full", thin ? "h-1.5" : "h-2.5", style.track)}
    >
      <span
        className={cn("absolute inset-y-0 left-0 rounded-full", style.fill)}
        style={{ width: `${percent(pace.spent, pace.budget)}%` }}
      />
      {/* where spend would be today at an even pace */}
      <span
        className="absolute -inset-y-1 w-0.5 rounded-full bg-foreground"
        style={{ left: `calc(${percent(pace.expectedByToday, pace.budget)}% - 1px)` }}
      />
    </div>
  )
}

function StatusLabel({ pace }: { pace: MonthPace }): React.ReactElement {
  const Icon = pace.status === "over" ? TriangleAlert : pace.status === "over-pace" ? TrendingUp : CircleCheck
  return (
    <span className={cn("flex items-center gap-1 text-sm font-medium", STATUS_STYLES[pace.status].text)}>
      <Icon className="h-4 w-4" />
      {PACE_LABELS[pace.status]}
    </span>
  )
}

function leftText(pace: MonthPace, currency: string): string {
  return pace.left >= 0
    ? `${formatMoney(pace.left, currency)} left of ${formatMoney(pace.budget, currency)}`
    : `${formatMoney(-pace.left, currency)} over ${formatMoney(pace.budget, currency)}`
}

export async function MonthSpendWidget({
  userId,
  currency,
  budget,
}: {
  userId: string
  currency: string
  budget: Budget
}): Promise<React.ReactElement> {
  const now = new Date()
  const transactions = await getSpendTransactions(userId)
  const { months } = spendByMonth(transactions, currency)
  const { current, previous, changePct } = monthComparison(months, now)
  const pace = budget.monthly ? monthPace(current.cents, budget.monthly, now) : null
  // item rows are only needed for sub-category spend, so a monthly-only budget skips the query
  const subCategories = hasSubCategoryBudget(budget)
    ? subCategoryPaces(transactions, await getProductItemRows(userId), currency, budget, now)
    : []

  return (
    <Card className="w-full h-full sm:max-w-xs">
      <CardHeader className="pb-2">
        <CardTitle>
          <Link href="/insights">{monthLabel(current.month)} so far &rarr;</Link>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-1">
        <span className="text-3xl font-semibold">{formatMoney(current.cents, currency)}</span>
        <span className="text-sm text-muted-foreground">{receipts(current.receipts)}</span>
        {pace && (
          <div className="mt-2 flex flex-col gap-1.5">
            <PaceMeter pace={pace} label={`Spent ${formatMoney(pace.spent, currency)} of the monthly budget`} />
            <div className="flex flex-wrap items-center justify-between gap-x-3 text-sm">
              <span className="tabular-nums">{leftText(pace, currency)}</span>
              <StatusLabel pace={pace} />
            </div>
            <span className="text-sm text-muted-foreground tabular-nums">
              Projected month end: {formatMoney(pace.projectedMonthEnd, currency)}
            </span>
          </div>
        )}
        {subCategories.length > 0 && (
          <ul className="mt-2 flex flex-col gap-2">
            {subCategories.map((row) => (
              <li
                key={row.subCategory}
                className="flex flex-col gap-1"
                title={`${row.subCategory}: ${PACE_LABELS[row.status]}`}
              >
                <span className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="truncate">{row.subCategory}</span>
                  <span className={cn("shrink-0 tabular-nums", STATUS_STYLES[row.status].text)}>
                    {formatMoney(row.spent, currency)} / {formatMoney(row.budget, currency)}
                  </span>
                </span>
                <PaceMeter pace={row} label={`Spent ${formatMoney(row.spent, currency)} on ${row.subCategory}`} thin />
              </li>
            ))}
          </ul>
        )}
        <span className="mt-2 text-sm text-muted-foreground">
          {monthLabel(previous.month, false)}: {formatMoney(previous.cents, currency)}, {receipts(previous.receipts)}
          {changePct !== null && <span className="font-medium text-foreground"> ({formatChange(changePct)})</span>}
        </span>
      </CardContent>
    </Card>
  )
}
