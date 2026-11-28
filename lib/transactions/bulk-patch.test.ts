import { describe, expect, it } from "vitest"
import {
  applyDatePatch,
  buildBulkPatch,
  bulkPatchSchema,
  bulkUpdateSchema,
  bulkUpdateSummary,
  planBulkUpdate,
  type BulkEditForm,
  type DatePatch,
} from "@/lib/transactions/bulk-patch"

const day = (iso: string) => new Date(`${iso}T00:00:00Z`)
const iso = (date: Date | null) => date?.toISOString().slice(0, 10) ?? null

describe("applyDatePatch", () => {
  it("sets a date to UTC midnight of that day, with or without a current date", () => {
    expect(applyDatePatch(day("2025-01-05"), { mode: "set", date: "2025-03-10" })).toEqual(day("2025-03-10"))
    expect(applyDatePatch(null, { mode: "set", date: "2025-03-10" })).toEqual(day("2025-03-10"))
  })

  it("shifts within a month and across month and year ends", () => {
    expect(iso(applyDatePatch(day("2025-04-10"), { mode: "shift", days: 3 }))).toBe("2025-04-13")
    expect(iso(applyDatePatch(day("2025-04-29"), { mode: "shift", days: 3 }))).toBe("2025-05-02")
    expect(iso(applyDatePatch(day("2025-12-30"), { mode: "shift", days: 5 }))).toBe("2026-01-04")
    expect(iso(applyDatePatch(day("2025-01-02"), { mode: "shift", days: -3 }))).toBe("2024-12-30")
    expect(iso(applyDatePatch(day("2024-02-28"), { mode: "shift", days: 1 }))).toBe("2024-02-29")
  })

  it("reads the calendar day in Auckland, not UTC", () => {
    // 2025-04-12 15:00 UTC is already 2025-04-13 in Auckland
    expect(iso(applyDatePatch(new Date("2025-04-12T15:00:00Z"), { mode: "shift", days: 1 }))).toBe("2025-04-14")
    // across the NZ daylight-saving start (2025-09-28) the day count stays exact
    expect(iso(applyDatePatch(day("2025-09-27"), { mode: "shift", days: 2 }))).toBe("2025-09-29")
  })

  it("moves to a month keeping the day, clamped to the month end", () => {
    const move = (year: number, month: number): DatePatch => ({ mode: "move", year, month })
    expect(iso(applyDatePatch(day("2025-01-15"), move(2024, 6)))).toBe("2024-06-15")
    expect(iso(applyDatePatch(day("2025-01-31"), move(2025, 4)))).toBe("2025-04-30")
    expect(iso(applyDatePatch(day("2025-01-31"), move(2025, 2)))).toBe("2025-02-28")
    expect(iso(applyDatePatch(day("2025-01-31"), move(2024, 2)))).toBe("2024-02-29")
    expect(iso(applyDatePatch(day("2025-01-31"), move(2025, 12)))).toBe("2025-12-31")
  })

  it("skips rows without a date for shift and move", () => {
    expect(applyDatePatch(null, { mode: "shift", days: 1 })).toBeNull()
    expect(applyDatePatch(null, { mode: "move", year: 2025, month: 2 })).toBeNull()
    expect(applyDatePatch(new Date("invalid"), { mode: "shift", days: 1 })).toBeNull()
  })
})

describe("bulkPatchSchema", () => {
  it("rejects an empty patch", () => {
    expect(bulkPatchSchema.safeParse({}).success).toBe(false)
    expect(bulkPatchSchema.safeParse({ merchant: undefined }).success).toBe(false)
  })

  it("rejects an unknown transaction type and unknown keys", () => {
    expect(bulkPatchSchema.safeParse({ type: "refund" }).success).toBe(false)
    expect(bulkPatchSchema.safeParse({ type: "income" }).success).toBe(true)
    expect(bulkPatchSchema.safeParse({ userId: "x", merchant: "A" }).success).toBe(false)
  })

  it("rejects a bad month, year or zero shift", () => {
    expect(bulkPatchSchema.safeParse({ date: { mode: "move", year: 2025, month: 13 } }).success).toBe(false)
    expect(bulkPatchSchema.safeParse({ date: { mode: "move", year: 2025, month: 0 } }).success).toBe(false)
    expect(bulkPatchSchema.safeParse({ date: { mode: "move", year: 2025, month: 1.5 } }).success).toBe(false)
    expect(bulkPatchSchema.safeParse({ date: { mode: "move", year: 25, month: 3 } }).success).toBe(false)
    expect(bulkPatchSchema.safeParse({ date: { mode: "move", year: 2025, month: 3 } }).success).toBe(true)
    expect(bulkPatchSchema.safeParse({ date: { mode: "shift", days: 0 } }).success).toBe(false)
    expect(bulkPatchSchema.safeParse({ date: { mode: "shift", days: 2.5 } }).success).toBe(false)
  })

  it("rejects an impossible set date and an unknown date mode", () => {
    expect(bulkPatchSchema.safeParse({ date: { mode: "set", date: "2025-04-31" } }).success).toBe(false)
    expect(bulkPatchSchema.safeParse({ date: { mode: "set", date: "10/04/2025" } }).success).toBe(false)
    expect(bulkPatchSchema.safeParse({ date: { mode: "set", date: "2025-04-30" } }).success).toBe(true)
    expect(bulkPatchSchema.safeParse({ date: { mode: "clear" } }).success).toBe(false)
  })

  it("rejects blank codes and merchant", () => {
    expect(bulkPatchSchema.safeParse({ categoryCode: " " }).success).toBe(false)
    expect(bulkPatchSchema.safeParse({ merchant: "" }).success).toBe(false)
  })

  it("requires uuid ids", () => {
    const patch = { merchant: "A" }
    expect(bulkUpdateSchema.safeParse({ ids: [], patch }).success).toBe(false)
    expect(bulkUpdateSchema.safeParse({ ids: ["1"], patch }).success).toBe(false)
    expect(bulkUpdateSchema.safeParse({ ids: ["3f2b8c1e-5a4d-4e6f-9a7b-1c2d3e4f5a6b"], patch }).success).toBe(true)
  })
})

describe("buildBulkPatch", () => {
  const blank: BulkEditForm = {
    dateMode: "leave",
    date: "",
    days: "",
    month: "",
    categoryCode: "-",
    projectCode: "",
    merchant: "  ",
    type: "-",
  }

  it("leaves everything out for an untouched form, which the schema rejects", () => {
    expect(buildBulkPatch(blank)).toEqual({})
    expect(bulkPatchSchema.safeParse(buildBulkPatch(blank)).success).toBe(false)
  })

  it("builds each date mode", () => {
    expect(buildBulkPatch({ ...blank, dateMode: "set", date: "2025-02-03" })).toEqual({
      date: { mode: "set", date: "2025-02-03" },
    })
    expect(buildBulkPatch({ ...blank, dateMode: "shift", days: "-2" })).toEqual({ date: { mode: "shift", days: -2 } })
    expect(buildBulkPatch({ ...blank, dateMode: "move", month: "2024-11" })).toEqual({
      date: { mode: "move", year: 2024, month: 11 },
    })
  })

  it("turns missing date inputs into values the schema rejects", () => {
    expect(bulkPatchSchema.safeParse(buildBulkPatch({ ...blank, dateMode: "shift" })).success).toBe(false)
    expect(bulkPatchSchema.safeParse(buildBulkPatch({ ...blank, dateMode: "move", month: "11/2024" })).success).toBe(
      false
    )
    expect(bulkPatchSchema.safeParse(buildBulkPatch({ ...blank, dateMode: "set" })).success).toBe(false)
  })

  it("sets trimmed fields", () => {
    const patch = buildBulkPatch({ ...blank, categoryCode: "food", merchant: " New World ", type: "expense" })
    expect(patch).toEqual({ categoryCode: "food", merchant: "New World", type: "expense" })
    expect(bulkPatchSchema.safeParse(patch).success).toBe(true)
  })
})

describe("planBulkUpdate", () => {
  const rows = [
    { id: "a", issuedAt: day("2025-03-31") },
    { id: "b", issuedAt: null },
  ]

  it("applies fields to every row and counts rows whose date was skipped", () => {
    const plan = planBulkUpdate(rows, { date: { mode: "move", year: 2025, month: 2 }, categoryCode: "food" })
    expect(plan.skipped).toBe(1)
    expect(plan.updates).toEqual([
      { id: "a", data: { categoryCode: "food", issuedAt: day("2025-02-28") } },
      { id: "b", data: { categoryCode: "food" } },
    ])
  })

  it("writes nothing for an undated row when only the date changes", () => {
    const plan = planBulkUpdate(rows, { date: { mode: "shift", days: 1 } })
    expect(plan).toEqual({ updates: [{ id: "a", data: { issuedAt: day("2025-04-01") } }], skipped: 1 })
  })

  it("sets a date on undated rows", () => {
    const plan = planBulkUpdate(rows, { date: { mode: "set", date: "2025-01-01" } })
    expect(plan.skipped).toBe(0)
    expect(plan.updates.map((update) => update.data.issuedAt)).toEqual([day("2025-01-01"), day("2025-01-01")])
  })
})

describe("bulkUpdateSummary", () => {
  it("reports updated rows alone when nothing was skipped or missing", () => {
    expect(bulkUpdateSummary({ updated: 1, skipped: 0, missing: 0 })).toBe("Updated 1 transaction")
    expect(bulkUpdateSummary({ updated: 0, skipped: 0, missing: 0 })).toBe("Updated 0 transactions")
  })

  it("adds the undated and missing counts", () => {
    expect(bulkUpdateSummary({ updated: 3, skipped: 2, missing: 0 })).toBe(
      "Updated 3 transactions; 2 without a date kept no date"
    )
    expect(bulkUpdateSummary({ updated: 3, skipped: 0, missing: 1 })).toBe(
      "Updated 3 transactions; 1 transaction no longer found"
    )
    expect(bulkUpdateSummary({ updated: 2, skipped: 1, missing: 2 })).toBe(
      "Updated 2 transactions; 1 without a date kept no date; 2 transactions no longer found"
    )
  })
})
