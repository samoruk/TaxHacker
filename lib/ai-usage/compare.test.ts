import { describe, expect, it } from "vitest"
import { compareSummary, SavedReceipt, savedItemTotals } from "./compare"

const saved: SavedReceipt = {
  merchant: "Pak'nSave Royal Oak",
  issuedAt: new Date("2026-11-30T00:00:00.000Z"),
  total: 4350,
  currencyCode: "NZD",
  itemTotals: [1200, 3150],
}

const matching = {
  merchant: "  pak'nsave   royal oak ",
  issuedAt: "2026-11-30",
  total: 43.5,
  currencyCode: "nzd",
  items: [
    { name: "Milk", total: 12 },
    { name: "Coffee", total: 31.5 },
  ],
}

describe("compareSummary", () => {
  it("finds no differences when the model agrees", () => {
    const summary = compareSummary(saved, matching)
    expect(summary.differing).toEqual([])
    expect(summary.model.totalCents).toBe(4350)
    expect(summary.model.itemsCheck.status).toBe("ok")
    expect(summary.saved.issuedAt).toBe("2026-11-30")
  })

  it("lists the fields that differ", () => {
    const summary = compareSummary(saved, {
      ...matching,
      merchant: "Countdown",
      issuedAt: "2026-11-03",
      total: 45,
      currencyCode: "AUD",
      items: [{ name: "Milk", total: 12 }],
    })
    expect(summary.differing).toEqual(["merchant", "issuedAt", "total", "currencyCode", "itemCount", "itemsCheck"])
    expect(summary.model.itemsCheck.status).toBe("mismatch")
  })

  it("treats missing output fields as empty and different", () => {
    const summary = compareSummary(saved, {})
    expect(summary.model).toMatchObject({
      merchant: null,
      issuedAt: null,
      totalCents: null,
      currencyCode: null,
      itemCount: 0,
    })
    expect(summary.model.itemsCheck.status).toBe("no-items")
    expect(summary.differing).toEqual(["merchant", "issuedAt", "total", "currencyCode", "itemCount", "itemsCheck"])
  })

  it("matches when both sides are missing the same fields", () => {
    const empty: SavedReceipt = { merchant: null, issuedAt: null, total: null, currencyCode: null, itemTotals: [] }
    expect(compareSummary(empty, { merchant: "", items: "none" }).differing).toEqual([])
  })

  it("converts model major units to cents exactly once", () => {
    const summary = compareSummary(saved, { ...matching, total: "43.50", items: [{ name: "All", total: "43.5" }] })
    expect(summary.model.totalCents).toBe(4350)
    expect(summary.model.itemsCheck).toMatchObject({ status: "ok", itemsSum: 4350, gap: 0 })
    expect(summary.saved.totalCents).toBe(4350)
  })

  it("keeps the day of a model datetime and flags an unreadable date", () => {
    expect(compareSummary(saved, { ...matching, issuedAt: "2026-11-30T14:05:00" }).differing).toEqual([])
    const odd = compareSummary(saved, { ...matching, issuedAt: "30/11/2026" })
    expect(odd.model.issuedAt).toBe("30/11/2026")
    expect(odd.differing).toEqual(["issuedAt"])
  })

  it("reports items-vs-total status on both sides", () => {
    const savedGap = { ...saved, itemTotals: [1200, 3100] }
    const summary = compareSummary(savedGap, matching)
    expect(summary.saved.itemsCheck).toMatchObject({ status: "small", gap: -50 })
    expect(summary.model.itemsCheck.status).toBe("ok")
    expect(summary.differing).toEqual(["itemsCheck"])
  })

  it("counts only items the save would keep", () => {
    const summary = compareSummary(saved, { ...matching, items: [...matching.items, { name: " ", total: 1 }, null] })
    expect(summary.model.itemCount).toBe(2)
    expect(summary.differing).toEqual([])
  })

  it("reads a saved date in Auckland time", () => {
    const lateUtc = { ...saved, issuedAt: new Date("2026-11-30T12:30:00.000Z") }
    expect(compareSummary(lateUtc, matching).saved.issuedAt).toBe("2026-12-01")
  })
})

describe("savedItemTotals", () => {
  it("prefers item rows", () => {
    expect(savedItemTotals([{ total: 100 }, { total: null }], { items: [{ total: 5 }] })).toEqual([100, null])
  })

  it("falls back to extra.items", () => {
    expect(savedItemTotals([], { items: [{ total: 250 }, { total: "x" }, null] })).toEqual([250, null, null])
  })

  it("returns nothing without items", () => {
    expect(savedItemTotals([], null)).toEqual([])
    expect(savedItemTotals([], { items: "none" })).toEqual([])
  })
})
