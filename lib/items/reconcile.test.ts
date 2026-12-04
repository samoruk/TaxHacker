import { describe, expect, it } from "vitest"
import { majorToCents, reconcileItems } from "./reconcile"

describe("reconcileItems", () => {
  it("is ok when the items add up exactly", () => {
    expect(reconcileItems(1000, [250, 750])).toEqual({ status: "ok", itemsSum: 1000, gap: 0 })
  })

  it("treats a gap of up to 2 cents as rounding", () => {
    expect(reconcileItems(1000, [333, 333, 332])).toEqual({ status: "ok", itemsSum: 998, gap: -2 })
    expect(reconcileItems(1000, [1002])).toMatchObject({ status: "ok", gap: 2 })
  })

  it("calls a gap from 3 cents to 1 dollar small", () => {
    expect(reconcileItems(1000, [997])).toMatchObject({ status: "small", gap: -3 })
    expect(reconcileItems(1000, [1100])).toMatchObject({ status: "small", gap: 100 })
  })

  it("flags a mismatch over 1 dollar when items are short", () => {
    expect(reconcileItems(5000, [1000, 2000])).toEqual({ status: "mismatch", itemsSum: 3000, gap: -2000 })
    expect(reconcileItems(1000, [899])).toMatchObject({ status: "mismatch", gap: -101 })
  })

  it("flags a mismatch over 1 dollar when items are over", () => {
    expect(reconcileItems(1000, [800, 400])).toEqual({ status: "mismatch", itemsSum: 1200, gap: 200 })
  })

  it("nets negative discount lines into the sum", () => {
    expect(reconcileItems(900, [500, 600, -200])).toEqual({ status: "ok", itemsSum: 900, gap: 0 })
    expect(reconcileItems(1100, [500, 600, -200])).toMatchObject({ status: "mismatch", gap: -200 })
  })

  it("is unknown when the receipt total is null", () => {
    expect(reconcileItems(null, [500, 600])).toEqual({ status: "unknown", itemsSum: 1100, gap: 0 })
  })

  it("is unknown when any item total is null", () => {
    expect(reconcileItems(1100, [500, null, 600])).toEqual({ status: "unknown", itemsSum: 1100, gap: 0 })
    expect(reconcileItems(2000, [500, null])).toMatchObject({ status: "unknown", itemsSum: 500 })
  })

  it("reports no-items for an empty list, whatever the total", () => {
    expect(reconcileItems(1000, [])).toEqual({ status: "no-items", itemsSum: 0, gap: 0 })
    expect(reconcileItems(null, [])).toEqual({ status: "no-items", itemsSum: 0, gap: 0 })
  })
})

describe("majorToCents", () => {
  it("converts numbers and numeric strings with the save rounding", () => {
    expect(majorToCents(3.49)).toBe(349)
    expect(majorToCents(-2)).toBe(-200)
    expect(majorToCents("12.5")).toBe(1250)
    expect(majorToCents(0)).toBe(0)
  })

  it("returns null for missing or junk values", () => {
    expect(majorToCents(null)).toBeNull()
    expect(majorToCents(undefined)).toBeNull()
    expect(majorToCents("")).toBeNull()
    expect(majorToCents("  ")).toBeNull()
    expect(majorToCents("abc")).toBeNull()
    expect(majorToCents(Number.NaN)).toBeNull()
    expect(majorToCents(Infinity)).toBeNull()
    expect(majorToCents({})).toBeNull()
  })
})
