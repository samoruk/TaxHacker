import { formatChange } from "@/lib/insights/format"
import { PriceChange, PriceChanges as PriceChangesData } from "@/lib/insights/spend"
import { formatUnitPrice, productPath } from "@/lib/items/aggregate"
import { ArrowDown, ArrowUp } from "lucide-react"
import Link from "next/link"

function ChangeList({
  title,
  changes,
  currency,
  up,
}: {
  title: string
  changes: PriceChange[]
  currency: string
  up: boolean
}): React.ReactElement {
  const Icon = up ? ArrowUp : ArrowDown
  return (
    <div className="flex flex-col gap-2">
      <h4 className="text-sm font-medium text-muted-foreground">{title}</h4>
      {changes.length ? (
        <ul className="divide-y">
          {changes.map((change) => (
            <li key={`${change.key}|${change.per}`} className="flex items-center justify-between gap-3 py-2">
              <div className="flex min-w-0 flex-col">
                <Link href={productPath(change.key)} className="truncate text-sm font-medium hover:underline">
                  {change.name}
                </Link>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {formatUnitPrice(change.firstPrice, change.per, currency)} ({change.firstDay}) →{" "}
                  {formatUnitPrice(change.lastPrice, change.per, currency)} ({change.lastDay})
                </span>
              </div>
              <span className="flex shrink-0 items-center gap-1 text-sm font-medium tabular-nums">
                <Icon className={up ? "h-4 w-4 text-red-500" : "h-4 w-4 text-green-600"} aria-hidden />
                {formatChange(change.changePct)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">None in this range.</p>
      )}
    </div>
  )
}

export function PriceChanges({ data, currency }: { data: PriceChangesData; currency: string }): React.ReactElement {
  if (!data.changes.length) {
    return (
      <p className="text-sm text-muted-foreground">
        No product was bought on two different days in this range, so there is no price change to show.
      </p>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm">
        Median change <span className="font-semibold tabular-nums">{formatChange(data.median)}</span>{" "}
        <span className="text-muted-foreground">
          over {data.changes.length} product{data.changes.length === 1 ? "" : "s"} bought on more than one day, first vs
          last price per unit
        </span>
      </p>
      <div className="grid gap-6 md:grid-cols-2">
        <ChangeList title="Up the most" changes={data.up} currency={currency} up />
        <ChangeList title="Down the most" changes={data.down} currency={currency} up={false} />
      </div>
    </div>
  )
}
