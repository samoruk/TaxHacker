import { barPercent } from "@/lib/insights/format"
import { formatMoney } from "@/lib/items/aggregate"
import { cn } from "@/lib/utils"

export type BarListRow = {
  key: string
  label: string
  detail?: string
  cents: number
  muted?: boolean
}

export function BarList({ rows, currency }: { rows: BarListRow[]; currency: string }): React.ReactElement {
  const max = Math.max(0, ...rows.map((row) => Math.abs(row.cents)))

  return (
    <ul className="flex flex-col gap-2">
      {rows.map((row) => {
        const value = formatMoney(row.cents, currency)
        return (
          <li
            key={row.key}
            title={`${row.label}: ${value}${row.detail ? `, ${row.detail}` : ""}`}
            className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[minmax(8rem,14rem)_minmax(0,1fr)_6.5rem]"
          >
            <span className="flex min-w-0 items-baseline gap-2 text-sm">
              <span className="truncate">{row.label}</span>
              {row.detail && <span className="shrink-0 text-xs text-muted-foreground">{row.detail}</span>}
            </span>
            <span className="text-right text-sm tabular-nums sm:order-last">{value}</span>
            <span className="col-span-2 h-3 sm:col-span-1">
              {/* square at the baseline, rounded at the data end; negatives (discounts) are drawn de-emphasised */}
              <span
                className={cn(
                  "block h-full rounded-r-[4px] transition-opacity group-hover:opacity-75",
                  row.muted || row.cents < 0 ? "bg-muted-foreground/40" : "bg-chart-2"
                )}
                style={{ width: `${barPercent(row.cents, max)}%` }}
              />
            </span>
          </li>
        )
      })}
    </ul>
  )
}
