import { describe, expect, it } from "vitest"
import { aggregateProducts, ProductItemRow } from "./aggregate"
import { dueLabel, gapLabel, planRepeatBuys, repeatStats } from "./repeat"

// midnight UTC is midday in Auckland, so each of these is plainly that Auckland calendar day
const day = (iso: string) => new Date(`${iso}T00:00:00Z`)
const days = (...isos: string[]) => isos.map(day)

describe("repeatStats", () => {
  it("reads a weekly buy as due on its usual day", () => {
    expect(repeatStats(days("2026-11-01", "2026-11-08", "2026-11-15", "2026-11-22"), day("2026-11-29"))).toEqual({
      days: 4,
      lastBought: "2026-11-22",
      medianGap: 7,
      nextDue: "2026-11-29",
      daysUntilDue: 0,
      status: "due",
    })
  })

  it("uses the median gap for irregular buys, ignoring one long break", () => {
    const stats = repeatStats(days("2026-10-01", "2026-10-05", "2026-10-15", "2026-10-18"), day("2026-10-20"))
    expect(stats).toMatchObject({ medianGap: 4, nextDue: "2026-10-22", daysUntilDue: 2, status: "due" })
  })

  it("averages the two middle gaps for an even count and rounds the next due day", () => {
    const stats = repeatStats(
      days("2026-10-01", "2026-10-04", "2026-10-14", "2026-10-20", "2026-10-22"),
      day("2026-10-22")
    )
    expect(stats).toMatchObject({ medianGap: 4.5, nextDue: "2026-10-27", daysUntilDue: 5, status: "soon" })
  })

  it("needs exactly three distinct days", () => {
    expect(repeatStats(days("2026-11-01", "2026-11-08", "2026-11-15"), day("2026-11-16"))).toMatchObject({
      days: 3,
      medianGap: 7,
      status: "soon",
    })
    expect(repeatStats(days("2026-11-01", "2026-11-08"), day("2026-11-16"))).toBeNull()
    expect(repeatStats([], day("2026-11-16"))).toBeNull()
  })

  it("collapses purchases on the same Auckland day, including across midnight UTC", () => {
    const stats = repeatStats(
      [
        day("2026-11-01"),
        new Date("2026-11-07T12:30:00Z"), // 01:30 on 8 Nov in Auckland
        day("2026-11-08"),
        new Date("2026-11-08T10:00:00Z"), // 23:00 on 8 Nov in Auckland
      ],
      day("2026-11-10")
    )
    expect(stats).toBeNull()

    const three = repeatStats(
      [...days("2026-11-01", "2026-11-08"), new Date("2026-11-14T11:30:00Z")],
      day("2026-11-16")
    )
    expect(three).toMatchObject({ days: 3, lastBought: "2026-11-15", medianGap: 7 })
  })

  it("skips missing and invalid dates", () => {
    const stats = repeatStats(
      [null, new Date("x"), ...days("2026-11-01", "2026-11-08", "2026-11-15")],
      day("2026-11-20")
    )
    expect(stats?.days).toBe(3)
    expect(repeatStats(days("2026-11-01", "2026-11-08", "2026-11-15"), new Date("x"))).toBeNull()
  })

  it("marks the soon window from seven to three days before the due day", () => {
    const weekly = days("2026-11-01", "2026-11-15", "2026-11-29")
    const at = (today: string) => repeatStats(weekly, day(today))
    expect(at("2026-12-05")).toMatchObject({ daysUntilDue: 8, status: "ok" })
    expect(at("2026-12-06")).toMatchObject({ daysUntilDue: 7, status: "soon" })
    expect(at("2026-12-10")).toMatchObject({ daysUntilDue: 3, status: "soon" })
    expect(at("2026-12-11")).toMatchObject({ daysUntilDue: 2, status: "due" })
  })

  it("stays due while overdue up to three usual gaps, then lapses", () => {
    const weekly = days("2026-11-01", "2026-11-08", "2026-11-15")
    expect(repeatStats(weekly, day("2026-11-25"))).toMatchObject({ daysUntilDue: -3, status: "due" })
    expect(repeatStats(weekly, day("2026-12-13"))).toMatchObject({ daysUntilDue: -21, status: "due" })
    expect(repeatStats(weekly, day("2026-12-14"))).toMatchObject({ daysUntilDue: -22, status: "lapsed" })
  })
})

let counter = 0

function row(name: string, date: string, overrides: Partial<ProductItemRow> = {}): ProductItemRow {
  counter++
  return {
    id: `i${counter}`,
    transactionId: `t${counter}`,
    name,
    productName: null,
    quantity: 1,
    unit: null,
    unitPrice: null,
    total: 500,
    packSize: null,
    packUnit: null,
    subCategory: null,
    merchant: "New World",
    issuedAt: day(date),
    currencyCode: "NZD",
    type: "expense",
    ...overrides,
  }
}

describe("planRepeatBuys", () => {
  const rows = [
    ...["2026-11-01", "2026-11-08", "2026-11-15", "2026-11-22"].map((date) => row("MILK 2L", date)),
    ...["2026-11-05", "2026-11-12", "2026-11-19"].map((date) => row("BREAD", date)),
    ...["2026-11-03", "2026-11-13", "2026-11-23"].map((date) => row("YOGHURT", date)),
    ...["2026-01-01", "2026-01-08", "2026-01-15"].map((date) => row("CHIPS", date)),
    ...["2026-11-01", "2026-11-20"].map((date) => row("CHEESE", date)),
    // discount lines are not purchases, so they never add a day
    row("CHEESE", "2026-11-25", { total: -100 }),
    ...["2026-10-01", "2026-10-15"].map((date) => row("EGGS", date)),
    row("EGGS", "2026-10-29", { issuedAt: null }),
  ]
  const products = aggregateProducts(rows)
  const plan = planRepeatBuys(rows, products, day("2026-11-27"))

  it("lists due and soon products, soonest due first, with the cheapest store", () => {
    expect(plan.upcoming.map((entry) => [entry.name, entry.stats.status, entry.stats.daysUntilDue])).toEqual([
      ["Bread", "due", -1],
      ["Milk", "due", 2],
      ["Yoghurt", "soon", 6],
    ])
    const bread = products.find((product) => product.name === "Bread")
    expect(plan.upcoming[0].cheapest).toBe(bread?.cheapest)
    expect(plan.upcoming[0].bestPrice).toBe(bread?.bestPrice)
  })

  it("puts lapsed products in their own list and leaves out ones bought on fewer than three days", () => {
    expect(plan.lapsed.map((entry) => entry.name)).toEqual(["Chips"])
    const listed = [...plan.upcoming, ...plan.lapsed].map((entry) => entry.name)
    expect(listed).not.toContain("Cheese")
    expect(listed).not.toContain("Eggs")
  })

  it("sorts lapsed products by the most recent purchase", () => {
    const older = [
      ...["2025-01-01", "2025-01-08", "2025-01-15"].map((date) => row("RICE", date)),
      ...["2025-06-01", "2025-06-08", "2025-06-15"].map((date) => row("OATS", date)),
    ]
    const lapsed = planRepeatBuys(older, aggregateProducts(older), day("2026-11-27")).lapsed
    expect(lapsed.map((entry) => entry.name)).toEqual(["Oats", "Rice"])
  })

  it("returns empty lists without rows", () => {
    expect(planRepeatBuys([], [], day("2026-11-27"))).toEqual({ upcoming: [], lapsed: [] })
  })
})

describe("labels", () => {
  it("says when a product is due", () => {
    expect(dueLabel(0)).toBe("due today")
    expect(dueLabel(1)).toBe("due in 1 day")
    expect(dueLabel(5)).toBe("due in 5 days")
    expect(dueLabel(-1)).toBe("overdue 1 day")
    expect(dueLabel(-4)).toBe("overdue 4 days")
  })

  it("describes the usual gap", () => {
    expect(gapLabel(7)).toBe("every 7 days")
    expect(gapLabel(4.5)).toBe("every ~5 days")
    expect(gapLabel(1)).toBe("every day")
  })
})
