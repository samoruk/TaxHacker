import { BudgetMonth } from "@/lib/budget/budget"
import { axisMonths, axisTicks, formatAxisMoney, monthLabel } from "@/lib/insights/format"
import { formatMoney } from "@/lib/items/aggregate"
import { cn } from "@/lib/utils"

const SLOT = 40
const BAR = 24
const RADIUS = 4
const AXIS_WIDTH = 56
const TOP = 20
const PLOT_HEIGHT = 160
const X_BAND = 34

function columnPath(x: number, top: number, base: number): string {
  const r = Math.min(RADIUS, base - top, BAR / 2)
  return `M${x},${base}V${top + r}A${r},${r} 0 0 1 ${x + r},${top}H${x + BAR - r}A${r},${r} 0 0 1 ${x + BAR},${top + r}V${base}Z`
}

function versusBudget(month: BudgetMonth, currency: string): string {
  if (month.budget === null) return ""
  const diff = month.cents - month.budget
  return diff > 0 ? `${formatMoney(diff, currency)} over` : `${formatMoney(-diff, currency)} under`
}

export function MonthChart({
  months,
  currency,
  currentMonth,
}: {
  months: BudgetMonth[]
  currency: string
  currentMonth: string
}): React.ReactElement {
  const budget = months[0]?.budget ?? null
  const ticks = axisTicks(Math.max(0, budget ?? 0, ...months.map((month) => month.cents)))
  const top = ticks[ticks.length - 1] || 1
  const base = TOP + PLOT_HEIGHT
  const width = AXIS_WIDTH + months.length * SLOT + 8
  const height = base + X_BAND
  const y = (cents: number) => base - (Math.max(0, cents) / top) * PLOT_HEIGHT
  const highest = months.reduce((best, month, index) => (month.cents > months[best].cents ? index : best), 0)
  // the highest and the newest month get a cap label; neighbours would collide, so then only the highest
  const labelled = new Set([highest, ...(months.length - 1 - highest >= 2 ? [months.length - 1] : [])])
  const axis = axisMonths(months.map((month) => month.month))

  return (
    <figure className="flex flex-col gap-2">
      {/* row-reverse starts a too-wide chart scrolled to the newest months on a phone */}
      <div className="flex flex-row-reverse overflow-x-auto md:flex-row">
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          className="shrink-0 text-[11px]"
          role="img"
          aria-label={`Monthly spend, ${monthLabel(months[0].month)} to ${monthLabel(months[months.length - 1].month)}${budget !== null ? `, budget ${formatMoney(budget, currency)} a month` : ""}`}
        >
          {ticks.map((tick) => (
            <g key={tick}>
              <line x1={AXIS_WIDTH} x2={width} y1={y(tick)} y2={y(tick)} className="stroke-border" strokeWidth={1} />
              <text
                x={AXIS_WIDTH - 8}
                y={y(tick)}
                dy="0.32em"
                textAnchor="end"
                className="fill-muted-foreground tabular-nums"
              >
                {formatAxisMoney(tick, top, currency)}
              </text>
            </g>
          ))}
          {months.map((month, index) => {
            const x = AXIS_WIDTH + index * SLOT + (SLOT - BAR) / 2
            const partial = month.month === currentMonth
            const vs = versusBudget(month, currency)
            const title = `${monthLabel(month.month)}${partial ? " (so far)" : ""}: ${formatMoney(month.cents, currency)}, ${month.receipts} receipt${month.receipts === 1 ? "" : "s"}${vs ? `, ${vs} budget` : ""}`
            return (
              <g key={month.month} tabIndex={0} aria-label={title} className="group outline-none">
                <title>{title}</title>
                <rect x={x - (SLOT - BAR) / 2} y={TOP} width={SLOT} height={PLOT_HEIGHT} fill="transparent" />
                {month.cents > 0 && (
                  <path
                    d={columnPath(x, y(month.cents), base)}
                    className={cn(
                      "transition-opacity group-hover:opacity-75 group-focus-visible:opacity-75",
                      month.overBudget ? "fill-red-500" : "fill-chart-2",
                      partial && "opacity-50 group-hover:opacity-40 group-focus-visible:opacity-40"
                    )}
                  />
                )}
                {labelled.has(index) && month.cents > 0 && (
                  <text
                    x={x + BAR / 2}
                    y={y(month.cents) - 6}
                    textAnchor="middle"
                    className="fill-foreground font-medium tabular-nums"
                  >
                    {formatAxisMoney(month.cents, top, currency)}
                  </text>
                )}
                <text x={x + BAR / 2} y={base + 15} textAnchor="middle" className="fill-muted-foreground">
                  {axis[index].label}
                </text>
                {axis[index].year && (
                  <text x={x + BAR / 2} y={base + 29} textAnchor="middle" className="fill-muted-foreground">
                    {axis[index].year}
                  </text>
                )}
              </g>
            )
          })}
          <line x1={AXIS_WIDTH} x2={width} y1={base} y2={base} className="stroke-muted-foreground/40" strokeWidth={1} />
          {budget !== null && (
            <line
              x1={AXIS_WIDTH}
              x2={width}
              y1={y(budget)}
              y2={y(budget)}
              className="pointer-events-none stroke-foreground"
              strokeWidth={1.5}
              strokeDasharray="5 4"
            />
          )}
        </svg>
      </div>
      <figcaption className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
          {budget !== null && (
            <span className="flex items-center gap-1.5">
              <svg width={18} height={6} aria-hidden="true">
                <line
                  x1={0}
                  x2={18}
                  y1={3}
                  y2={3}
                  className="stroke-foreground"
                  strokeWidth={1.5}
                  strokeDasharray="5 4"
                />
              </svg>
              Budget {formatMoney(budget, currency)} a month; columns above it are red
            </span>
          )}
          {months.some((month) => month.month === currentMonth) && (
            <span>The lighter column is this month so far.</span>
          )}
        </span>
        <details className="w-full sm:w-auto">
          <summary className="cursor-pointer">Show as table</summary>
          <table className="mt-2 w-full text-sm text-foreground tabular-nums">
            <thead className="text-muted-foreground">
              <tr>
                <th className="py-1 pr-4 text-left font-normal">Month</th>
                <th className="py-1 pr-4 text-right font-normal">Spend</th>
                <th className={cn("py-1 text-right font-normal", budget !== null && "pr-4")}>Receipts</th>
                {budget !== null && <th className="py-1 text-right font-normal">Budget</th>}
              </tr>
            </thead>
            <tbody>
              {months.map((month) => (
                <tr key={month.month} className="border-t">
                  <td className="py-1 pr-4">{monthLabel(month.month)}</td>
                  <td className="py-1 pr-4 text-right">{formatMoney(month.cents, currency)}</td>
                  <td className={cn("py-1 text-right", budget !== null && "pr-4")}>{month.receipts}</td>
                  {budget !== null && (
                    <td className={cn("py-1 text-right", month.overBudget && "text-red-600 dark:text-red-400")}>
                      {versusBudget(month, currency)}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      </figcaption>
    </figure>
  )
}
