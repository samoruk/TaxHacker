"use client"

import { Button, buttonVariants } from "@/components/ui/button"
import { insightsHref, monthLabel, rangePresets, sameRange } from "@/lib/insights/format"
import type { MonthRange } from "@/lib/insights/spend"
import { cn } from "@/lib/utils"
import { Loader2 } from "lucide-react"
import { useEffect, useState } from "react"

const SELECT = "h-8 rounded-md border border-input bg-transparent px-2 text-sm shadow-sm"

// plain document navigations on purpose: next 15.5's client router drops about one in three query-only
// navigations (fetched, never committed), so neither <Link> nor router.push is used here
export function RangePicker({ months, range }: { months: string[]; range: MonthRange }): React.ReactElement {
  const [selected, setSelected] = useState<MonthRange>(range)
  const [isPending, setIsPending] = useState(false)
  const [from, setFrom] = useState(range.from ?? months[0])
  const [to, setTo] = useState(range.to ?? months[months.length - 1])
  const newestFirst = [...months].reverse()

  // a back/forward restore from the bfcache brings back the pending state of the page that was left
  useEffect(() => {
    const reset = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      setIsPending(false)
      setSelected(range)
      setFrom(range.from ?? months[0])
      setTo(range.to ?? months[months.length - 1])
    }
    window.addEventListener("pageshow", reset)
    return () => window.removeEventListener("pageshow", reset)
  }, [range, months])

  const start = (next: MonthRange) => {
    setSelected(next)
    setFrom(next.from ?? months[0])
    setTo(next.to ?? months[months.length - 1])
    setIsPending(true)
  }

  return (
    <div className="flex flex-wrap items-center gap-2" aria-busy={isPending}>
      {rangePresets(months).map((preset) => (
        <a
          key={preset.label}
          href={insightsHref(preset.range)}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
            start(preset.range)
          }}
          className={cn(
            buttonVariants({ variant: sameRange(preset.range, selected) ? "default" : "outline", size: "sm" }),
            "h-8"
          )}
        >
          {preset.label}
        </a>
      ))}
      <form
        action="/insights"
        method="get"
        className="flex flex-wrap items-center gap-2"
        onSubmit={() => start(from <= to ? { from, to } : { from: to, to: from })}
      >
        <select
          name="from"
          value={from}
          onChange={(event) => setFrom(event.target.value)}
          aria-label="From month"
          className={SELECT}
        >
          {newestFirst.map((month) => (
            <option key={month} value={month}>
              {monthLabel(month)}
            </option>
          ))}
        </select>
        <span className="text-sm text-muted-foreground">to</span>
        <select
          name="to"
          value={to}
          onChange={(event) => setTo(event.target.value)}
          aria-label="To month"
          className={SELECT}
        >
          {newestFirst.map((month) => (
            <option key={month} value={month}>
              {monthLabel(month)}
            </option>
          ))}
        </select>
        <Button type="submit" variant="secondary" size="sm" className="h-8" disabled={isPending}>
          {isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-label="Loading" /> : "Show"}
        </Button>
      </form>
    </div>
  )
}
