import { describe, expect, it } from "vitest"
import { ALL_TIME_PERIOD, dashboardRange, twelveMonthsBefore } from "@/lib/dates/dashboard-range"

// 2026-12-05 09:00 in Auckland (NZDT, UTC+13) is still 2026-12-04 in UTC
const NOW = new Date("2026-12-04T20:00:00Z")

describe("twelveMonthsBefore", () => {
  it("goes back one calendar year", () => {
    expect(twelveMonthsBefore("2026-12-05")).toBe("2025-12-05")
  })

  it("clamps a leap day", () => {
    expect(twelveMonthsBefore("2028-02-29")).toBe("2027-02-28")
  })
})

describe("dashboardRange", () => {
  it("defaults to the last 12 months from the Auckland day, open-ended", () => {
    expect(dashboardRange({}, NOW)).toEqual({ dateFrom: "2025-12-05", preset: "last-12-months" })
  })

  it("treats empty URL values as missing", () => {
    expect(dashboardRange({ dateFrom: "", dateTo: "" }, NOW).preset).toBe("last-12-months")
  })

  it("shows everything only when all time is asked for", () => {
    expect(dashboardRange({ period: ALL_TIME_PERIOD }, NOW)).toEqual({ preset: "all-time" })
  })

  it("keeps dates from the URL, even with a stale all-time marker", () => {
    expect(dashboardRange({ dateFrom: "2026-11-07", dateTo: "2026-12-05", period: ALL_TIME_PERIOD }, NOW)).toEqual({
      dateFrom: "2026-11-07",
      dateTo: "2026-12-05",
      preset: "custom",
    })
    expect(dashboardRange({ dateTo: "2026-06-30" }, NOW)).toEqual({ dateTo: "2026-06-30", preset: "custom" })
  })
})
