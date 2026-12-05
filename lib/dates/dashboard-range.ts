import { aucklandDay } from "@/lib/duplicates/match"

export const ALL_TIME_PERIOD = "all"

export type DashboardRangeInput = { dateFrom?: string; dateTo?: string; period?: string }

export type DashboardRange = {
  dateFrom?: string
  dateTo?: string
  preset: "last-12-months" | "all-time" | "custom"
}

export function twelveMonthsBefore(day: string): string {
  const [year, month, date] = day.split("-")
  // a leap day has no twin a year earlier
  const shifted = month === "02" && date === "29" ? "28" : date
  return `${Number(year) - 1}-${month}-${shifted}`
}

// "All time" needs its own marker: without dates the default (last 12 months, open-ended) applies
export function dashboardRange(input: DashboardRangeInput, now: Date): DashboardRange {
  if (input.dateFrom || input.dateTo) {
    return { dateFrom: input.dateFrom || undefined, dateTo: input.dateTo || undefined, preset: "custom" }
  }
  if (input.period === ALL_TIME_PERIOD) return { preset: "all-time" }
  return { dateFrom: twelveMonthsBefore(aucklandDay(now)), preset: "last-12-months" }
}
