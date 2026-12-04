import { Button, buttonVariants } from "@/components/ui/button"
import { insightsHref, monthLabel, rangePresets, sameRange } from "@/lib/insights/format"
import { MonthRange } from "@/lib/insights/spend"
import { cn } from "@/lib/utils"
import Link from "next/link"

const SELECT = "h-8 rounded-md border border-input bg-transparent px-2 text-sm shadow-sm"

// a plain GET form, so the range lives in the URL and works without client JS
export function RangePicker({ months, range }: { months: string[]; range: MonthRange }): React.ReactElement {
  const newestFirst = [...months].reverse()

  return (
    <div className="flex flex-wrap items-center gap-2">
      {rangePresets(months).map((preset) => (
        <Link
          key={preset.label}
          href={insightsHref(preset.range)}
          className={cn(
            buttonVariants({ variant: sameRange(preset.range, range) ? "default" : "outline", size: "sm" }),
            "h-8"
          )}
        >
          {preset.label}
        </Link>
      ))}
      <form action="/insights" method="get" className="flex flex-wrap items-center gap-2">
        <select name="from" defaultValue={range.from ?? months[0]} aria-label="From month" className={SELECT}>
          {newestFirst.map((month) => (
            <option key={month} value={month}>
              {monthLabel(month)}
            </option>
          ))}
        </select>
        <span className="text-sm text-muted-foreground">to</span>
        <select name="to" defaultValue={range.to ?? months[months.length - 1]} aria-label="To month" className={SELECT}>
          {newestFirst.map((month) => (
            <option key={month} value={month}>
              {monthLabel(month)}
            </option>
          ))}
        </select>
        <Button type="submit" variant="secondary" size="sm" className="h-8">
          Show
        </Button>
      </form>
    </div>
  )
}
