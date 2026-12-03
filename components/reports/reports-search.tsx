"use client"

import { Input } from "@/components/ui/input"
import { reportsListHref } from "@/lib/reports/links"
import { reportSearchQuery } from "@/lib/reports/query"
import { TagCount } from "@/lib/reports/tags"
import { cn } from "@/lib/utils"
import { Loader2 } from "lucide-react"
import { useRouter } from "next/navigation"
import { useEffect, useRef, useState, useTransition } from "react"

const SEARCH_DEBOUNCE_MS = 300

export function ReportsSearch({ q, tag, tags }: { q: string; tag: string; tags: TagCount[] }): React.ReactElement {
  const router = useRouter()
  const [value, setValue] = useState(q)
  const [isPending, startTransition] = useTransition()
  const requested = useRef(q)

  // a query that changed elsewhere (a tag link in a row, back button) replaces the text, one this box asked for does not
  useEffect(() => {
    if (q === requested.current) return
    requested.current = q
    setValue(q)
  }, [q])

  useEffect(() => {
    // compared normalised, since the server answers with the collapsed query and would otherwise loop
    const next = reportSearchQuery(value)
    if (next === q) return
    const timer = setTimeout(() => {
      requested.current = next
      startTransition(() => router.replace(reportsListHref({ q: next, tag }), { scroll: false }))
    }, SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [value, q, tag, router])

  const toggleTag = (chip: string): void => {
    requested.current = reportSearchQuery(value)
    const href = reportsListHref({ q: requested.current, tag: chip === tag ? "" : chip })
    startTransition(() => router.replace(href, { scroll: false }))
  }

  // the active tag stays visible even when no report carries it any more, so it can be switched off
  const chips = tag && !tags.some((chip) => chip.tag === tag) ? [{ tag, count: 0 }, ...tags] : tags

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2 max-w-md">
        <Input
          type="search"
          placeholder="Search reports..."
          aria-label="Search reports"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
        {isPending && <Loader2 className="h-4 w-4 shrink-0 animate-spin text-muted-foreground" />}
      </div>
      {chips.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {chips.map((chip) => (
            <button
              key={chip.tag}
              type="button"
              aria-pressed={chip.tag === tag}
              onClick={() => toggleTag(chip.tag)}
              className={cn(
                "inline-flex items-center gap-1 rounded-md border px-2.5 py-0.5 text-xs font-semibold transition-colors",
                chip.tag === tag
                  ? "border-transparent bg-primary text-primary-foreground hover:bg-primary/80"
                  : "bg-background hover:bg-secondary"
              )}
            >
              {chip.tag}
              <span className="opacity-60">{chip.count}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
