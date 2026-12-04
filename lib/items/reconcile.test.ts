import { describe, expect, it } from "vitest"
import {
  isItemsCheck,
  majorToCents,
  mismatchedTransactionIds,
  reconcileItems,
  transactionIdsWithStatus,
} from "./reconcile"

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

describe("mismatchedTransactionIds", () => {
  const sum = (transactionId: string, count: number, total: number, nullTotals = 0) => ({
    transactionId,
    count,
    sum: total,
    nullTotals,
  })

  it("skips transactions without a sums entry", () => {
    expect(mismatchedTransactionIds([{ id: "a", total: 1000 }], [])).toEqual([])
  })

  it("skips a sums entry with zero items", () => {
    expect(mismatchedTransactionIds([{ id: "a", total: 1000 }], [sum("a", 0, 0)])).toEqual([])
  })

  it("skips transactions with a null item total or a null receipt total", () => {
    const transactions = [
      { id: "a", total: 5000 },
      { id: "b", total: null },
    ]
    expect(mismatchedTransactionIds(transactions, [sum("a", 3, 1000, 1), sum("b", 2, 1000)])).toEqual([])
  })

  it("lists only mismatches over a dollar from a mixed set, in transaction order", () => {
    const transactions = [
      { id: "ok", total: 1000 },
      { id: "short", total: 5000 },
      { id: "small", total: 1000 },
      { id: "over", total: 1000 },
      { id: "none", total: 1000 },
      { id: "unknown", total: 1000 },
      { id: "discounted", total: 900 },
    ]
    const sums = [
      sum("over", 2, 1200),
      sum("ok", 2, 1001),
      sum("short", 2, 3000),
      sum("small", 1, 1050),
      sum("unknown", 2, 200, 1),
      sum("discounted", 3, 1100),
      sum("orphan", 1, 99999),
    ]
    expect(mismatchedTransactionIds(transactions, sums)).toEqual(["short", "over", "discounted"])
  })
})

describe("transactionIdsWithStatus", () => {
  const transactions = [
    { id: "ok", total: 1000 },
    { id: "small", total: 1000 },
    { id: "short", total: 5000 },
    { id: "none", total: 1000 },
  ]
  const sums = [
    { transactionId: "ok", count: 1, sum: 1001, nullTotals: 0 },
    { transactionId: "small", count: 2, sum: 1050, nullTotals: 0 },
    { transactionId: "short", count: 2, sum: 3000, nullTotals: 0 },
  ]

  it("lists the transactions with the asked status", () => {
    expect(transactionIdsWithStatus(transactions, sums, "small")).toEqual(["small"])
    expect(transactionIdsWithStatus(transactions, sums, "mismatch")).toEqual(["short"])
  })
})

describe("isItemsCheck", () => {
  it("accepts only the filter values", () => {
    expect(isItemsCheck("mismatch")).toBe(true)
    expect(isItemsCheck("small")).toBe(true)
    expect(isItemsCheck("ok")).toBe(false)
    expect(isItemsCheck("")).toBe(false)
    expect(isItemsCheck(undefined)).toBe(false)
  })
})
