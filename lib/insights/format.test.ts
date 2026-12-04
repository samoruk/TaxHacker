import { describe, expect, it } from "vitest"
import {
  axisMonths,
  axisTicks,
  barPercent,
  foldStores,
  formatAxisMoney,
  formatChange,
  insightsHref,
  monthComparison,
  monthLabel,
  OTHER_STORES_KEY,
  rangePresets,
  sameRange,
  shiftMonth,
} from "./format"
import { StoreSpend } from "./spend"

describe("shiftMonth", () => {
  it("crosses year boundaries both ways", () => {
    expect(shiftMonth("2026-01", -1)).toBe("2025-12")
    expect(shiftMonth("2026-12", 1)).toBe("2027-01")
    expect(shiftMonth("2026-11", -11)).toBe("2025-12")
    expect(shiftMonth("2026-05", 0)).toBe("2026-05")
  })
})

describe("monthLabel and axisMonths", () => {
  it("names the month with or without the year", () => {
    expect(monthLabel("2026-11")).toBe("Nov 2026")
    expect(monthLabel("2026-01", false)).toBe("Jan")
  })

  it("puts the year under the first column and every January", () => {
    expect(axisMonths(["2025-11", "2025-12", "2026-01", "2026-02"])).toEqual([
      { month: "2025-11", label: "Nov", year: "2025" },
      { month: "2025-12", label: "Dec", year: null },
      { month: "2026-01", label: "Jan", year: "2026" },
      { month: "2026-02", label: "Feb", year: null },
    ])
  })
})

describe("axisTicks", () => {
  it("steps by 1, 2 or 5 times a power of ten and reaches the max", () => {
    expect(axisTicks(123_456)).toEqual([0, 50_000, 100_000, 150_000])
    expect(axisTicks(80_000)).toEqual([0, 20_000, 40_000, 60_000, 80_000])
    expect(axisTicks(100_000)).toEqual([0, 50_000, 100_000])
  })

  it("never steps below one dollar", () => {
    expect(axisTicks(250)).toEqual([0, 100, 200, 300])
  })

  it("returns a lone zero for an empty or invalid max", () => {
    expect(axisTicks(0)).toEqual([0])
    expect(axisTicks(-5)).toEqual([0])
    expect(axisTicks(Number.NaN)).toEqual([0])
  })

  it("always ends at or above the max", () => {
    for (const max of [1, 99, 101, 999, 12_345, 99_999, 1_234_567]) {
      const ticks = axisTicks(max)
      expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(max)
      expect(ticks.length).toBeLessThanOrEqual(6)
    }
  })
})

describe("formatAxisMoney", () => {
  it("prints whole dollars below $10,000 and compact above, one style per axis", () => {
    expect(formatAxisMoney(150_000, 150_000, "NZD")).toBe("$1,500")
    expect(formatAxisMoney(0, 150_000, "NZD")).toBe("$0")
    expect(formatAxisMoney(1_500_000, 2_000_000, "NZD")).toBe("$15K")
    expect(formatAxisMoney(500_000, 2_000_000, "NZD")).toBe("$5K")
  })

  it("falls back to a bare number for an unknown currency", () => {
    expect(formatAxisMoney(12_345, 20_000, "")).toBe("123")
  })
})

describe("barPercent", () => {
  it("scales by the largest absolute value", () => {
    expect(barPercent(50, 200)).toBe(25)
    expect(barPercent(-100, 200)).toBe(50)
    expect(barPercent(200, 200)).toBe(100)
  })

  it("gives a non-zero value a sliver and zero nothing", () => {
    expect(barPercent(1, 100_000)).toBe(1)
    expect(barPercent(0, 100)).toBe(0)
    expect(barPercent(10, 0)).toBe(0)
  })
})

describe("formatChange", () => {
  it("signs and rounds the percentage", () => {
    expect(formatChange(12.4)).toBe("+12%")
    expect(formatChange(-5.6)).toBe("−6%")
    expect(formatChange(0.3)).toBe("0%")
    expect(formatChange(null)).toBe("")
    expect(formatChange(Number.POSITIVE_INFINITY)).toBe("")
  })
})

describe("foldStores", () => {
  const store = (name: string, cents: number, receipts = 1): StoreSpend => ({
    storeKey: name.toLowerCase(),
    merchant: name,
    cents,
    receipts,
  })

  it("keeps a short list as is", () => {
    const stores = [store("A", 300), store("B", 200)]
    expect(foldStores(stores, 3)).toBe(stores)
  })

  it("folds the tail into one row that keeps the totals", () => {
    const folded = foldStores([store("A", 500), store("B", 300), store("C", 200, 2), store("D", 100, 3)], 3)
    expect(folded.map((entry) => entry.merchant)).toEqual(["A", "B", "2 other stores"])
    expect(folded[2]).toMatchObject({ storeKey: OTHER_STORES_KEY, cents: 300, receipts: 5 })
    expect(folded.reduce((sum, entry) => sum + entry.cents, 0)).toBe(1100)
  })
})

describe("monthComparison", () => {
  const months = [
    { month: "2026-10", cents: 40_000, receipts: 4 },
    { month: "2026-11", cents: 50_000, receipts: 5 },
    { month: "2026-12", cents: 10_000, receipts: 1 },
  ]

  it("compares the Auckland month of now with the month before", () => {
    // 30 Nov 12:00 UTC is already 1 Dec in Auckland
    const result = monthComparison(months, new Date("2026-11-30T12:00:00Z"))
    expect(result.current).toEqual(months[2])
    expect(result.previous).toEqual(months[1])
    expect(result.changePct).toBe(-80)
  })

  it("fills missing months with zero and has no change against an empty month", () => {
    const result = monthComparison(months, new Date("2027-02-10T00:00:00Z"))
    expect(result.current).toEqual({ month: "2027-02", cents: 0, receipts: 0 })
    expect(result.previous).toEqual({ month: "2027-01", cents: 0, receipts: 0 })
    expect(result.changePct).toBeNull()
  })
})

describe("rangePresets and insightsHref", () => {
  it("counts back from the newest month with data", () => {
    expect(rangePresets(["2026-03", "2025-12", "2026-01"])).toEqual([
      { label: "All months", range: { from: null, to: null } },
      { label: "Last 3 months", range: { from: "2026-01", to: "2026-03" } },
      { label: "Last 12 months", range: { from: "2025-04", to: "2026-03" } },
      { label: "2026", range: { from: "2026-01", to: "2026-03" } },
    ])
  })

  it("has no presets without data", () => {
    expect(rangePresets([])).toEqual([])
  })

  it("builds the page link from a range", () => {
    expect(insightsHref({ from: null, to: null })).toBe("/insights")
    expect(insightsHref({ from: "2026-01", to: "2026-03" })).toBe("/insights?from=2026-01&to=2026-03")
    expect(insightsHref({ from: null, to: "2026-03" })).toBe("/insights?to=2026-03")
  })

  it("compares ranges by both ends", () => {
    expect(sameRange({ from: null, to: null }, { from: null, to: null })).toBe(true)
    expect(sameRange({ from: "2026-01", to: null }, { from: "2026-01", to: "2026-03" })).toBe(false)
  })
})
