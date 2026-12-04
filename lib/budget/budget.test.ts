import { describe, expect, it } from "vitest"
import {
  BUDGET_MONTHLY_FIELD,
  BUDGET_MONTHLY_SETTING,
  BUDGET_SUB_CATEGORIES,
  BUDGET_SUB_CATEGORIES_SETTING,
  budgetByMonth,
  budgetFieldName,
  budgetFromForm,
  centsToAmountInput,
  formatBudgetForSettings,
  hasSubCategoryBudget,
  monthPace,
  parseAmountInput,
  parseBudget,
  subCategoryPaces,
} from "@/lib/budget/budget"
import { SpendItem, SpendTransaction } from "@/lib/insights/spend"

describe("BUDGET_SUB_CATEGORIES", () => {
  it("leaves out discount, fees and other", () => {
    expect(BUDGET_SUB_CATEGORIES).not.toContain("discount")
    expect(BUDGET_SUB_CATEGORIES).not.toContain("fees")
    expect(BUDGET_SUB_CATEGORIES).not.toContain("other")
    expect(BUDGET_SUB_CATEGORIES).toContain("fresh produce")
  })
})

describe("parseBudget", () => {
  it("reads a monthly budget and sub-category budgets in cents", () => {
    const budget = parseBudget({
      [BUDGET_MONTHLY_SETTING]: "170000",
      [BUDGET_SUB_CATEGORIES_SETTING]: JSON.stringify({ "fresh produce": 30000, alcohol: 5050 }),
    })
    expect(budget).toEqual({ monthly: 170000, bySubCategory: { "fresh produce": 30000, alcohol: 5050 } })
  })

  it("means no budget when the settings are missing or blank", () => {
    expect(parseBudget({})).toEqual({ monthly: null, bySubCategory: {} })
    expect(parseBudget({ [BUDGET_MONTHLY_SETTING]: "", [BUDGET_SUB_CATEGORIES_SETTING]: "" })).toEqual({
      monthly: null,
      bySubCategory: {},
    })
  })

  it("drops garbage", () => {
    for (const monthly of ["abc", "12.5", "1e5", "-100", "99999999999999999999"]) {
      expect(parseBudget({ [BUDGET_MONTHLY_SETTING]: monthly }).monthly).toBeNull()
    }
    for (const subCategories of ["not json", "[1,2]", "null", "42", '"text"']) {
      expect(parseBudget({ [BUDGET_SUB_CATEGORIES_SETTING]: subCategories }).bySubCategory).toEqual({})
    }
    const budget = parseBudget({
      [BUDGET_SUB_CATEGORIES_SETTING]: JSON.stringify({ pantry: "100", frozen: 10.5, drinks: null, bakery: 2000 }),
    })
    expect(budget.bySubCategory).toEqual({ bakery: 2000 })
  })

  it("drops unknown and unbudgeted sub-category keys", () => {
    const budget = parseBudget({
      [BUDGET_SUB_CATEGORIES_SETTING]: JSON.stringify({
        vegetables: 100,
        other: 100,
        fees: 100,
        discount: 100,
        deli: 100,
      }),
    })
    expect(budget.bySubCategory).toEqual({ deli: 100 })
  })

  it("drops zero and negative amounts", () => {
    const budget = parseBudget({
      [BUDGET_MONTHLY_SETTING]: "0",
      [BUDGET_SUB_CATEGORIES_SETTING]: JSON.stringify({ pantry: 0, frozen: -500, drinks: 700 }),
    })
    expect(budget).toEqual({ monthly: null, bySubCategory: { drinks: 700 } })
  })
})

describe("formatBudgetForSettings", () => {
  it("writes both settings, blank when there is no budget", () => {
    expect(formatBudgetForSettings({ monthly: null, bySubCategory: {} })).toEqual({
      [BUDGET_MONTHLY_SETTING]: "",
      [BUDGET_SUB_CATEGORIES_SETTING]: "",
    })
  })

  it("round-trips through parseBudget", () => {
    const budget = { monthly: 170050, bySubCategory: { alcohol: 6000, "fresh produce": 30000 } }
    const settings = formatBudgetForSettings(budget)
    expect(settings[BUDGET_MONTHLY_SETTING]).toBe("170050")
    expect(Object.keys(JSON.parse(settings[BUDGET_SUB_CATEGORIES_SETTING]))).toEqual(["fresh produce", "alcohol"])
    expect(parseBudget(settings)).toEqual(budget)
  })
})

describe("amount inputs", () => {
  it("parses blank as no budget and dollars into cents", () => {
    expect(parseAmountInput("  ")).toEqual({ cents: null })
    expect(parseAmountInput("1700")).toEqual({ cents: 170000 })
    expect(parseAmountInput("$1,700.5")).toEqual({ cents: 170050 })
    expect(parseAmountInput("0.07")).toEqual({ cents: 7 })
  })

  it("rejects zero, negatives, text and more than two decimals", () => {
    for (const raw of ["0", "0.00", "-5", "abc", "12.345", "1.2.3"]) {
      expect(parseAmountInput(raw)).toHaveProperty("error")
    }
  })

  it("shows cents as an amount to edit", () => {
    expect(centsToAmountInput(170000)).toBe("1700")
    expect(centsToAmountInput(170050)).toBe("1700.50")
    expect(centsToAmountInput(7)).toBe("0.07")
    expect(centsToAmountInput(null)).toBe("")
  })
})

describe("budgetFromForm", () => {
  it("builds a budget, leaving blank fields out", () => {
    const result = budgetFromForm([
      [BUDGET_MONTHLY_FIELD, "1700"],
      [budgetFieldName("fresh produce"), "300"],
      [budgetFieldName("alcohol"), ""],
      ["$ACTION_ID_abc", "x"],
    ])
    expect(result).toEqual({ success: true, data: { monthly: 170000, bySubCategory: { "fresh produce": 30000 } } })
  })

  it("an all-blank form removes the budget", () => {
    expect(budgetFromForm([[BUDGET_MONTHLY_FIELD, ""]])).toEqual({
      success: true,
      data: { monthly: null, bySubCategory: {} },
    })
  })

  it("ignores fields for sub-categories without a budget", () => {
    const result = budgetFromForm([[budgetFieldName("other"), "50"]])
    expect(result).toEqual({ success: true, data: { monthly: null, bySubCategory: {} } })
  })

  it("returns an error per bad field and the values typed", () => {
    const result = budgetFromForm([
      [BUDGET_MONTHLY_FIELD, "-1"],
      [budgetFieldName("pantry"), "lots"],
      [budgetFieldName("deli"), "40"],
      ["$ACTION_ID_abc", "x"],
    ])
    if (result.success) throw new Error("expected errors")
    expect(Object.keys(result.errors)).toEqual([BUDGET_MONTHLY_FIELD, budgetFieldName("pantry")])
    expect(result.values).toEqual({
      [BUDGET_MONTHLY_FIELD]: "-1",
      [budgetFieldName("pantry")]: "lots",
      [budgetFieldName("deli")]: "40",
    })
  })

  it("round-trips through the settings", () => {
    const result = budgetFromForm([
      [BUDGET_MONTHLY_FIELD, "1700.50"],
      [budgetFieldName("drinks"), "60"],
    ])
    if (!result.success) throw new Error("expected a budget")
    expect(parseBudget(formatBudgetForSettings(result.data))).toEqual(result.data)
  })
})

// noon in Auckland (UTC+13 in summer), so the day is never in doubt
const nzNoon = (day: string) => new Date(`${day}T12:00:00+13:00`)

describe("monthPace", () => {
  it("expects one day's share on day 1 and projects it over the month", () => {
    const pace = monthPace(5000, 155000, nzNoon("2026-01-01"))
    expect(pace.fractionOfMonth).toBeCloseTo(1 / 31)
    expect(pace.expectedByToday).toBe(5000)
    expect(pace.projectedMonthEnd).toBe(155000)
    expect(pace.left).toBe(150000)
    expect(pace.status).toBe("on-pace")
  })

  it("compares mid-month spend with the even pace", () => {
    const today = nzNoon("2026-04-15")
    expect(monthPace(50000, 120000, today)).toEqual({
      spent: 50000,
      budget: 120000,
      left: 70000,
      fractionOfMonth: 0.5,
      expectedByToday: 60000,
      projectedMonthEnd: 100000,
      status: "under",
    })
    expect(monthPace(55000, 120000, today).status).toBe("on-pace")
    expect(monthPace(60000, 120000, today).status).toBe("on-pace")
    expect(monthPace(60001, 120000, today).status).toBe("over-pace")
  })

  it("expects the whole budget on the last day", () => {
    const pace = monthPace(110000, 120000, nzNoon("2026-02-28"))
    expect(pace.fractionOfMonth).toBe(1)
    expect(pace.expectedByToday).toBe(120000)
    expect(pace.projectedMonthEnd).toBe(110000)
    expect(pace.status).toBe("on-pace")
  })

  it("uses the Auckland day, not the UTC one", () => {
    // 11:30 UTC on 31 Jan is already 1 Feb in Auckland
    expect(monthPace(0, 280000, new Date("2026-01-31T11:30:00Z")).fractionOfMonth).toBeCloseTo(1 / 28)
    expect(monthPace(0, 310000, new Date("2026-01-31T10:30:00Z")).fractionOfMonth).toBe(1)
  })

  it("reports over budget with a negative amount left", () => {
    const pace = monthPace(130000, 120000, nzNoon("2026-04-20"))
    expect(pace.status).toBe("over")
    expect(pace.left).toBe(-10000)
    expect(monthPace(120000, 120000, nzNoon("2026-04-30")).status).toBe("on-pace")
  })

  it("projects zero when nothing is spent yet", () => {
    const pace = monthPace(0, 120000, nzNoon("2026-04-10"))
    expect(pace.projectedMonthEnd).toBe(0)
    expect(pace.status).toBe("under")
  })
})

describe("budgetByMonth", () => {
  const months = [
    { month: "2026-01", cents: 180000, receipts: 9 },
    { month: "2026-02", cents: 170000, receipts: 8 },
    { month: "2026-03", cents: 150000, receipts: 7 },
  ]

  it("marks months that spent more than the monthly budget", () => {
    expect(budgetByMonth(months, { monthly: 170000, bySubCategory: {} })).toEqual([
      { ...months[0], budget: 170000, overBudget: true },
      { ...months[1], budget: 170000, overBudget: false },
      { ...months[2], budget: 170000, overBudget: false },
    ])
  })

  it("marks nothing without a monthly budget", () => {
    expect(budgetByMonth(months, { monthly: null, bySubCategory: { alcohol: 100 } })).toEqual(
      months.map((month) => ({ ...month, budget: null, overBudget: false }))
    )
  })
})

describe("subCategoryPaces", () => {
  const transaction = (id: string, total: number, issuedAt: Date, overrides: Partial<SpendTransaction> = {}) => ({
    id,
    type: "expense",
    total,
    currencyCode: "NZD",
    issuedAt,
    merchant: "Shop",
    ...overrides,
  })
  const today = nzNoon("2026-04-15")
  const transactions: SpendTransaction[] = [
    transaction("t1", 10000, nzNoon("2026-04-02")),
    // 23:30 on 31 March in Auckland is still last month
    transaction("t2", 9000, new Date("2026-03-31T10:30:00Z")),
    transaction("t3", 4000, nzNoon("2026-04-10"), { currencyCode: "AUD" }),
    transaction("t4", 3000, nzNoon("2026-04-11"), { type: "income" }),
  ]
  const items: SpendItem[] = [
    { transactionId: "t1", subCategory: "fresh produce", total: 6000 },
    { transactionId: "t1", subCategory: "alcohol", total: 3000 },
    { transactionId: "t2", subCategory: "fresh produce", total: 9000 },
    { transactionId: "t3", subCategory: "fresh produce", total: 4000 },
    { transactionId: "t4", subCategory: "fresh produce", total: 3000 },
  ]

  it("paces each budgeted sub-category on this month's default-currency expenses, in list order", () => {
    const budget = { monthly: null, bySubCategory: { alcohol: 4000, "fresh produce": 20000, bakery: 5000 } }
    expect(subCategoryPaces(transactions, items, "NZD", budget, today)).toEqual([
      { subCategory: "fresh produce", ...monthPace(6000, 20000, today) },
      { subCategory: "bakery", ...monthPace(0, 5000, today) },
      { subCategory: "alcohol", ...monthPace(3000, 4000, today) },
    ])
  })

  it("returns nothing without a sub-category budget", () => {
    expect(subCategoryPaces(transactions, items, "NZD", { monthly: 100000, bySubCategory: {} }, today)).toEqual([])
  })
})

describe("hasSubCategoryBudget", () => {
  it("is true only when a budgeted sub-category has an amount", () => {
    expect(hasSubCategoryBudget({ monthly: 1000, bySubCategory: {} })).toBe(false)
    expect(hasSubCategoryBudget({ monthly: null, bySubCategory: { bakery: 500 } })).toBe(true)
    expect(hasSubCategoryBudget({ monthly: null, bySubCategory: { other: 500 } })).toBe(false)
  })
})
