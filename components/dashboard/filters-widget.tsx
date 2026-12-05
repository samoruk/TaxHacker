"use client"

import { DateRangePicker } from "@/components/forms/date-range-picker"
import { ALL_TIME_PERIOD } from "@/lib/dates/dashboard-range"
import { format } from "date-fns"
import { useRouter, useSearchParams } from "next/navigation"

export function FiltersWidget({
  defaultDate,
  defaultRange,
}: {
  defaultDate?: { from?: string; to?: string }
  defaultRange: string
}) {
  const router = useRouter()
  const searchParams = useSearchParams()

  return (
    <DateRangePicker
      defaultDate={
        defaultDate
          ? {
              from: defaultDate.from ? new Date(defaultDate.from) : undefined,
              to: defaultDate.to ? new Date(defaultDate.to) : undefined,
            }
          : undefined
      }
      defaultRange={defaultRange}
      onChange={(date) => {
        const params = new URLSearchParams(searchParams.toString())
        params.delete("dateFrom")
        params.delete("dateTo")
        params.delete("period")
        if (date?.from) {
          params.set("dateFrom", format(date.from, "yyyy-MM-dd"))
          if (date.to) params.set("dateTo", format(date.to, "yyyy-MM-dd"))
        } else {
          params.set("period", ALL_TIME_PERIOD)
        }
        router.push(`?${params.toString()}`)
      }}
    />
  )
}
