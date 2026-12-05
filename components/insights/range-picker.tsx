"use client"

import { Button, buttonVariants } from "@/components/ui/button"
import { insightsHref, monthLabel, rangePresets, sameRange } from "@/lib/insights/format"
import { MonthRange } from "@/lib/insights/spend"
import { cn } from "@/lib/utils"
import { Loader2 } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useState, useTransition } from "react"

const SELECT = "h-8 rounded-md border border-input bg-transparent px-2 text-sm shadow-sm"

// a search-param change keeps the segment mounted, so loading.tsx never shows: the picker owns the pending state.
// links and the GET form still work without client JS
export function RangePicker({ months, range }: { months: string[]; range: MonthRange }): React.ReactElement {
  const router = useRouter()
  const [isPending, startTransition] = useTransition()
  const [selected, setSelected] = useState<MonthRange>(range)
  const [from, setFrom] = useState(range.from ?? months[0])
  const [to, setTo] = useState(range.to ?? months[months.length - 1])
  const newestFirst = [...months].reverse()

  const go = (next: MonthRange) => {
    setSelected(next)
    setFrom(next.from ?? months[0])
    setTo(next.to ?? months[months.length - 1])
    startTransition(() => router.push(insightsHref(next)))
  }

  return (
    <div className="flex flex-wrap items-center gap-2" aria-busy={isPending}>
      {rangePresets(months).map((preset) => (
        <Link
          key={preset.label}
          href={insightsHref(preset.range)}
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
            event.preventDefault()
            go(preset.range)
          }}
          className={cn(
            buttonVariants({ variant: sameRange(preset.range, selected) ? "default" : "outline", size: "sm" }),
            "h-8"
          )}
        >
          {preset.label}
        </Link>
      ))}
      <form
        action="/insights"
        method="get"
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault()
          go(from <= to ? { from, to } : { from: to, to: from })
        }}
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
