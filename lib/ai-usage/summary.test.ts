import { describe, expect, it } from "vitest"
import {
  cacheReadShare,
  costPerAnalysis,
  formatShare,
  formatUsd,
  recentMonths,
  usageByKind,
  usageByMonth,
  usageInRange,
  usageTotals,
  UsageSummaryRow,
} from "@/lib/ai-usage/summary"

function row(overrides: Partial<UsageSummaryRow> = {}): UsageSummaryRow {
  return {
    createdAt: new Date("2026-12-05T01:00:00Z"),
    kind: "analyze",
    model: "claude-opus-5-5",
    ok: true,
    inputTokens: 1000,
    outputTokens: 200,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costMicroUsd: 8000,
    ...overrides,
  }
}

describe("usageByMonth", () => {
  it("puts a call in its Auckland month, not its UTC month", () => {
    // 2026-12-01 00:30 in Auckland (NZDT, UTC+13) and 2026-11-30 23:30 there
    const december = row({ createdAt: new Date("2026-11-30T11:30:00Z") })
    const november = row({ createdAt: new Date("2026-11-30T10:30:00Z") })
    expect(usageByMonth([december, november]).map((entry) => [entry.month, entry.calls])).toEqual([
      ["2026-12", 1],
      ["2026-11", 1],
    ])
  })

  it("sums tokens and cost and counts calls without a price separately", () => {
    const [month] = usageByMonth([
      row({ cacheReadTokens: 500, cacheWriteTokens: 100 }),
      row({ costMicroUsd: null, model: "gpt-4o-mini" }),
    ])
    expect(month).toMatchObject({
      month: "2026-12",
      calls: 2,
      inputTokens: 2000,
      outputTokens: 400,
      cacheReadTokens: 500,
      cacheWriteTokens: 100,
      tokens: 3000,
      costMicroUsd: 8000,
      unpriced: 1,
    })
  })

  it("zero-fills the months asked for and drops the others", () => {
    const old = row({ createdAt: new Date("2026-01-10T00:00:00Z") })
    const result = usageByMonth([row(), old], ["2026-12", "2026-11"])
    expect(result.map((entry) => [entry.month, entry.calls, entry.costMicroUsd])).toEqual([
      ["2026-12", 1, 8000],
      ["2026-11", 0, 0],
    ])
  })
})

describe("recentMonths", () => {
  it("counts back from the Auckland month of now", () => {
    expect(recentMonths(new Date("2026-12-31T12:00:00Z"), 3)).toEqual(["2027-01", "2026-12", "2026-11"])
  })
})

describe("usageByKind", () => {
  it("splits one month's calls by kind, every kind listed", () => {
    const rows = [
      row(),
      row({ kind: "analyze", costMicroUsd: 2000 }),
      row({ kind: "reextract", costMicroUsd: 500 }),
      row({ kind: "group", costMicroUsd: null }),
      row({ kind: "compare", createdAt: new Date("2026-10-01T00:00:00Z") }),
    ]
    expect(
      usageByKind(rows, "2026-12").map((entry) => [entry.kind, entry.calls, entry.costMicroUsd, entry.unpriced])
    ).toEqual([
      ["analyze", 2, 10000, 0],
      ["reextract", 1, 500, 0],
      ["group", 1, 0, 1],
      ["compare", 0, 0, 0],
    ])
  })
})

describe("costPerAnalysis", () => {
  it("averages ok analyze and compare calls per model, dated ids folded", () => {
    const rows = [
      row({ costMicroUsd: 6000 }),
      row({ model: "claude-opus-5-5-20261101", costMicroUsd: 10000, inputTokens: 3000 }),
      row({ ok: false, costMicroUsd: 900000, outputTokens: 16000 }),
      row({ kind: "reextract", costMicroUsd: 1 }),
      row({ kind: "compare", model: "claude-haiku-5-5", costMicroUsd: 100 }),
    ]
    expect(costPerAnalysis(rows)).toEqual([
      { model: "claude-opus-5-5", calls: 2, meanTokens: 2200, meanCostMicroUsd: 8000, priced: 2 },
      { model: "claude-haiku-5-5", calls: 1, meanTokens: 1200, meanCostMicroUsd: 100, priced: 1 },
    ])
  })

  it("averages cost over priced calls only and gives null when none is priced", () => {
    const rows = [
      row({ model: "gpt-4o-mini", costMicroUsd: null }),
      row({ model: "claude-sonnet-5-5", costMicroUsd: null }),
      row({ model: "claude-sonnet-5-5", costMicroUsd: 3000 }),
    ]
    expect(costPerAnalysis(rows)).toEqual([
      { model: "claude-sonnet-5-5", calls: 2, meanTokens: 1200, meanCostMicroUsd: 3000, priced: 1 },
      { model: "gpt-4o-mini", calls: 1, meanTokens: 1200, meanCostMicroUsd: null, priced: 0 },
    ])
  })
})

describe("usageInRange", () => {
  it("keeps the months of the range, open ends included", () => {
    const rows = [
      row({ createdAt: new Date("2026-10-15T00:00:00Z"), costMicroUsd: 1 }),
      row({ createdAt: new Date("2026-11-15T00:00:00Z"), costMicroUsd: 10 }),
      row({ costMicroUsd: 100 }),
    ]
    expect(usageInRange(rows, { from: "2026-11", to: "2026-11" }).costMicroUsd).toBe(10)
    expect(usageInRange(rows, { from: "2026-11", to: null }).costMicroUsd).toBe(110)
    expect(usageInRange(rows, { from: null, to: null }).calls).toBe(3)
  })
})

describe("cacheReadShare", () => {
  it("is cache reads over all prompt tokens, null without any", () => {
    expect(cacheReadShare(usageTotals([row({ inputTokens: 1000, cacheReadTokens: 3000 })]))).toBe(0.75)
    expect(cacheReadShare(usageTotals([]))).toBeNull()
    expect(formatShare(0.75)).toBe("75%")
    expect(formatShare(null)).toBe("–")
  })
})

describe("formatUsd", () => {
  it("keeps four decimals below a cent", () => {
    expect(formatUsd(40800)).toBe("US$0.04")
    expect(formatUsd(4080)).toBe("US$0.0041")
    expect(formatUsd(0)).toBe("US$0.00")
    expect(formatUsd(12_345_678)).toBe("US$12.35")
  })
})
