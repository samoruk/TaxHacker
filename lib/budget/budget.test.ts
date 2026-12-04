import { describe, expect, it } from "vitest"
import {
  BUDGET_MONTHLY_FIELD,
  BUDGET_MONTHLY_SETTING,
  BUDGET_SUB_CATEGORIES,
  BUDGET_SUB_CATEGORIES_SETTING,
  budgetFieldName,
  budgetFromForm,
  centsToAmountInput,
  formatBudgetForSettings,
  parseAmountInput,
  parseBudget,
} from "@/lib/budget/budget"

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
