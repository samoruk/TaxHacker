import { describe, expect, it } from "vitest"
import { ProductItemRow } from "@/lib/items/aggregate"
import {
  basketStats,
  inMonthRange,
  monthRange,
  NOT_ITEMISED,
  priceChanges,
  SpendItem,
  spendByMonth,
  spendByStore,
  spendBySubCategory,
  SpendTransaction,
} from "./spend"

let nextId = 0

function tx(overrides: Partial<SpendTransaction> = {}): SpendTransaction {
  nextId += 1
  return {
    id: `t${nextId}`,
    type: "expense",
    total: 1000,
    currencyCode: "NZD",
    issuedAt: new Date("2026-11-10T00:00:00Z"),
    merchant: "Pak'nSave",
    ...overrides,
  }
}

function item(transactionId: string, subCategory: string | null, total: number | null): SpendItem {
  return { transactionId, subCategory, total }
}

function row(overrides: Partial<ProductItemRow> = {}): ProductItemRow {
  nextId += 1
  return {
    id: `i${nextId}`,
    transactionId: "t",
    name: "MILK 2L",
    productName: "Milk",
    quantity: 1,
    unit: null,
    unitPrice: null,
    total: 400,
    packSize: 2000,
    packUnit: "ml",
    subCategory: "dairy & eggs",
    merchant: "Pak'nSave",
    issuedAt: new Date("2026-10-01T00:00:00Z"),
    currencyCode: "NZD",
    type: "expense",
    ...overrides,
  }
}

describe("spendByMonth", () => {
  it("puts a UTC evening on the last day of a month into the next Auckland month", () => {
    const { months } = spendByMonth(
      [
        tx({ issuedAt: new Date("2026-10-31T20:00:00Z"), total: 500 }),
        tx({ issuedAt: new Date("2026-10-31T09:00:00Z") }),
      ],
      "NZD"
    )
    expect(months).toEqual([
      { month: "2026-10", cents: 1000, receipts: 1 },
      { month: "2026-11", cents: 500, receipts: 1 },
    ])
  })

  it("leaves income out and fills empty months between the first and last", () => {
    const { months } = spendByMonth(
      [
        tx({ issuedAt: new Date("2026-08-10T00:00:00Z") }),
        tx({ issuedAt: new Date("2026-09-10T00:00:00Z"), type: "income", total: 99999 }),
        tx({ issuedAt: new Date("2026-10-10T00:00:00Z"), total: 300 }),
      ],
      "NZD"
    )
    expect(months).toEqual([
      { month: "2026-08", cents: 1000, receipts: 1 },
      { month: "2026-09", cents: 0, receipts: 0 },
      { month: "2026-10", cents: 300, receipts: 1 },
    ])
  })

  it("keeps other currencies out of the totals and lists them separately", () => {
    const result = spendByMonth(
      [
        tx({ total: 700, currencyCode: "nzd " }),
        tx({ total: 2000, currencyCode: "AUD" }),
        tx({ total: 50, currencyCode: "AUD" }),
      ],
      "NZD"
    )
    expect(result.months).toEqual([{ month: "2026-11", cents: 700, receipts: 1 }])
    expect(result.otherCurrencies).toEqual([{ currencyCode: "AUD", cents: 2050 }])
  })

  it("skips receipts without a date or a total", () => {
    const result = spendByMonth([tx({ issuedAt: null }), tx({ total: null }), tx({ issuedAt: new Date("bad") })], "NZD")
    expect(result).toEqual({ months: [], otherCurrencies: [] })
  })
})

describe("spendBySubCategory", () => {
  it("nets discount lines into the discount bucket and adds a not itemised remainder", () => {
    const a = tx({ total: 1000 })
    const b = tx({ total: 600 })
    const buckets = spendBySubCategory(
      [a, b],
      [
        item(a.id, "dairy", 500),
        item(a.id, "pantry", 300),
        item(a.id, "pantry", -100),
        item(a.id, null, 100),
        item(b.id, "Vegetables", 200),
      ],
      "NZD"
    )
    expect(buckets).toEqual([
      { subCategory: NOT_ITEMISED, cents: 600 },
      { subCategory: "dairy & eggs", cents: 500 },
      { subCategory: "pantry", cents: 300 },
      { subCategory: "fresh produce", cents: 200 },
      { subCategory: "other", cents: 100 },
      { subCategory: "discount", cents: -100 },
    ])
    expect(buckets.reduce((sum, bucket) => sum + bucket.cents, 0)).toBe(1600)
  })

  it("still adds up to receipt spend when items exceed a receipt's total", () => {
    const over = tx({ total: 1000 })
    const whole = tx({ total: 400 })
    const buckets = spendBySubCategory(
      [over, whole],
      [item(over.id, "bakery", 1200), item(over.id, "deli", null)],
      "NZD"
    )
    expect(buckets).toEqual([
      { subCategory: "bakery", cents: 1200 },
      { subCategory: NOT_ITEMISED, cents: 200 },
    ])
    expect(buckets.reduce((sum, bucket) => sum + bucket.cents, 0)).toBe(1400)
  })

  it("ignores items of income, other-currency and undated receipts", () => {
    const income = tx({ type: "income" })
    const aud = tx({ currencyCode: "AUD" })
    const undated = tx({ issuedAt: null })
    expect(
      spendBySubCategory(
        [income, aud, undated],
        [item(income.id, "pantry", 1000), item(aud.id, "pantry", 1000), item(undated.id, "pantry", 1000)],
        "NZD"
      )
    ).toEqual([])
  })
})

describe("spendByStore", () => {
  it("groups a chain with its branch and keeps the chain's spelling", () => {
    const stores = spendByStore(
      [
        tx({ merchant: "New World Stonefields", total: 300, issuedAt: new Date("2026-11-01T00:00:00Z") }),
        tx({ merchant: "New World", total: 200, issuedAt: new Date("2026-10-01T00:00:00Z") }),
        tx({ merchant: "Countdown", total: 1000 }),
        tx({ merchant: "New World Stonefields", total: 100, type: "income" }),
      ],
      "NZD"
    )
    expect(stores).toEqual([
      { storeKey: "countdown", merchant: "Countdown", cents: 1000, receipts: 1 },
      { storeKey: "new world", merchant: "New World", cents: 500, receipts: 2 },
    ])
  })

  it("keeps branches apart when the chain name never occurs and uses the latest spelling", () => {
    const stores = spendByStore(
      [
        tx({ merchant: "PAK'N SAVE ALBANY", issuedAt: new Date("2026-10-01T00:00:00Z") }),
        tx({ merchant: "Pak'n Save Albany", issuedAt: new Date("2026-11-01T00:00:00Z") }),
        tx({ merchant: "Pak'n Save Botany", total: 100 }),
      ],
      "NZD"
    )
    expect(stores.map((store) => [store.merchant, store.cents, store.receipts])).toEqual([
      ["Pak'n Save Albany", 2000, 2],
      ["Pak'n Save Botany", 100, 1],
    ])
  })
})

describe("basketStats", () => {
  it("reports receipts, mean and median overall and per month", () => {
    const stats = basketStats(
      [
        tx({ total: 1000, issuedAt: new Date("2026-10-02T00:00:00Z") }),
        tx({ total: 3000, issuedAt: new Date("2026-10-03T00:00:00Z") }),
        tx({ total: 2001, issuedAt: new Date("2026-11-02T00:00:00Z") }),
        tx({ total: 5000, type: "income" }),
      ],
      "NZD"
    )
    expect(stats).toEqual({
      receipts: 3,
      mean: 2000,
      median: 2001,
      months: [
        { month: "2026-10", receipts: 2, mean: 2000, median: 2000 },
        { month: "2026-11", receipts: 1, mean: 2001, median: 2001 },
      ],
    })
  })

  it("is all zero with no receipts", () => {
    expect(basketStats([], "NZD")).toEqual({ receipts: 0, mean: 0, median: 0, months: [] })
  })
})

describe("priceChanges", () => {
  it("needs priced purchases on two different Auckland days", () => {
    const sameDay = [
      row({ total: 400, issuedAt: new Date("2026-10-01T00:00:00Z") }),
      row({ total: 500, issuedAt: new Date("2026-10-01T05:00:00Z") }),
    ]
    expect(priceChanges(sameDay, "NZD").changes).toEqual([])

    const twoDays = [...sameDay, row({ total: 440, issuedAt: new Date("2026-10-08T00:00:00Z") })]
    expect(priceChanges(twoDays, "NZD").changes).toEqual([
      {
        key: "milk",
        name: "Milk",
        per: "L",
        purchases: 3,
        firstDay: "2026-10-01",
        lastDay: "2026-10-08",
        firstPrice: 200,
        lastPrice: 220,
        changePct: 10,
      },
    ])
  })

  it("skips discounts, unpriced rows, undated rows and other currencies", () => {
    const rows = [
      row({ total: 400 }),
      row({ total: -100, issuedAt: new Date("2026-10-05T00:00:00Z") }),
      row({ packSize: null, issuedAt: new Date("2026-10-06T00:00:00Z") }),
      row({ issuedAt: null }),
      row({ total: 900, currencyCode: "AUD", issuedAt: new Date("2026-10-07T00:00:00Z") }),
    ]
    expect(priceChanges(rows, "NZD")).toEqual({ changes: [], median: null, up: [], down: [] })
  })

  it("only compares expense lines, so an income or untyped line is not a price drop", () => {
    const bought = [
      row({ total: 400, issuedAt: new Date("2026-10-01T00:00:00Z") }),
      row({ total: 400, issuedAt: new Date("2026-10-01T02:00:00Z") }),
    ]
    const later = { total: 100, issuedAt: new Date("2026-10-08T00:00:00Z") }
    expect(priceChanges([...bought, row({ ...later, type: "income" })], "NZD").changes).toEqual([])
    expect(priceChanges([...bought, row({ ...later, type: null })], "NZD").changes).toEqual([])
    expect(priceChanges([...bought, row(later)], "NZD").changes).toEqual([
      expect.objectContaining({ key: "milk", firstPrice: 200, lastPrice: 50, changePct: -75 }),
    ])
  })

  it("reports the median change and the top five movers each way", () => {
    const product = (name: string, first: number, last: number) => [
      row({
        productName: name,
        total: first,
        packSize: 1,
        packUnit: "each",
        issuedAt: new Date("2026-09-01T00:00:00Z"),
      }),
      row({
        productName: name,
        total: last,
        packSize: 1,
        packUnit: "each",
        issuedAt: new Date("2026-11-01T00:00:00Z"),
      }),
    ]
    const rows = [
      ...product("Up 10", 100, 110),
      ...product("Up 20", 100, 120),
      ...product("Up 30", 100, 130),
      ...product("Up 40", 100, 140),
      ...product("Up 50", 100, 150),
      ...product("Up 60", 100, 160),
      ...product("Flat", 100, 100),
      ...product("Down 10", 100, 90),
      ...product("Down 50", 100, 50),
    ]
    const result = priceChanges(rows, "NZD")
    expect(result.changes).toHaveLength(9)
    expect(result.median).toBe(20)
    expect(result.up.map((change) => change.name)).toEqual(["Up 60", "Up 50", "Up 40", "Up 30", "Up 20"])
    expect(result.down.map((change) => change.name)).toEqual(["Down 50", "Down 10"])
  })
})

describe("monthRange", () => {
  it("reads valid months and swaps a reversed range", () => {
    expect(monthRange("2026-03", "2026-11")).toEqual({ from: "2026-03", to: "2026-11" })
    expect(monthRange("2026-11", "2026-03")).toEqual({ from: "2026-03", to: "2026-11" })
    expect(monthRange("2026-03", undefined)).toEqual({ from: "2026-03", to: null })
  })

  it("falls back to all months on bad input", () => {
    expect(monthRange(undefined, undefined)).toEqual({ from: null, to: null })
    expect(monthRange("2026-13", "garbage")).toEqual({ from: null, to: null })
    expect(monthRange(["2026-01"], "2026-1")).toEqual({ from: null, to: null })
    expect(monthRange("", "2026-00")).toEqual({ from: null, to: null })
  })
})

describe("inMonthRange", () => {
  const rows = [
    { issuedAt: new Date("2026-09-30T20:00:00Z") },
    { issuedAt: new Date("2026-09-15T00:00:00Z") },
    { issuedAt: null },
  ]

  it("filters by Auckland month and keeps everything for an open range", () => {
    expect(inMonthRange(rows, { from: "2026-10", to: "2026-10" })).toEqual([rows[0]])
    expect(inMonthRange(rows, { from: null, to: "2026-09" })).toEqual([rows[1]])
    expect(inMonthRange(rows, { from: null, to: null })).toBe(rows)
  })
})
