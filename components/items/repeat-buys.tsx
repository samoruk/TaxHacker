import { CheapestBadge } from "@/components/items/cheapest-badge"
import { formatUnitPrice, productPath } from "@/lib/items/aggregate"
import { dueLabel, gapLabel, RepeatEntry, RepeatPlan } from "@/lib/items/repeat"
import { cn } from "@/lib/utils"
import Link from "next/link"

function RepeatRow({ entry }: { entry: RepeatEntry }): React.ReactElement {
  const { stats, bestPrice, cheapest } = entry
  const price = bestPrice ? formatUnitPrice(bestPrice.lastPrice, bestPrice.per, bestPrice.currencyCode) : ""
  return (
    <li className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <Link href={productPath(entry.key)} className="font-medium hover:underline">
          {entry.name}
        </Link>
        {stats.status !== "lapsed" && (
          <span
            className={cn("text-sm", stats.status === "due" ? "font-medium text-orange-600" : "text-muted-foreground")}
          >
            {dueLabel(stats.daysUntilDue)}
          </span>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
        <span>last {stats.lastBought}</span>
        <span>{gapLabel(stats.medianGap)}</span>
        {bestPrice && (
          <span className="flex items-center gap-2">
            {bestPrice.merchant || "Unknown store"}
            {price && (cheapest ? <CheapestBadge>{price}</CheapestBadge> : <span>{price}</span>)}
          </span>
        )}
      </div>
    </li>
  )
}

export function RepeatBuys({ plan }: { plan: RepeatPlan }): React.ReactElement | null {
  if (!plan.upcoming.length && !plan.lapsed.length) return null

  return (
    <section className="mb-8 rounded-md border p-4">
      <h3 className="text-xl font-semibold tracking-tight">Probably due</h3>
      {plan.upcoming.length > 0 ? (
        <ul className="mt-2 divide-y">
          {plan.upcoming.map((entry) => (
            <RepeatRow key={entry.key} entry={entry} />
          ))}
        </ul>
      ) : (
        <p className="mt-2 text-sm text-muted-foreground">Nothing due in the next week.</p>
      )}

      {plan.lapsed.length > 0 && (
        <details className="mt-4">
          <summary className="cursor-pointer text-sm text-muted-foreground">
            Lapsed ({plan.lapsed.length}): not bought for more than three usual gaps
          </summary>
          <ul className="mt-2 divide-y opacity-80">
            {plan.lapsed.map((entry) => (
              <RepeatRow key={entry.key} entry={entry} />
            ))}
          </ul>
        </details>
      )}
    </section>
  )
}
