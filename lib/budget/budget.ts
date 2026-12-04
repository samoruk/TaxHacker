import { aucklandDay } from "@/lib/duplicates/match"
import {
  aucklandMonth,
  inMonthRange,
  MonthSpend,
  SpendItem,
  spendBySubCategory,
  SpendTransaction,
} from "@/lib/insights/spend"
import { SUB_CATEGORIES, SubCategory } from "@/lib/items/sub-categories"

export const BUDGET_MONTHLY_SETTING = "budget_monthly"
export const BUDGET_SUB_CATEGORIES_SETTING = "budget_sub_categories"

// discounts, fees and "other" are not spending you plan for, so they get no budget
const NOT_BUDGETED: readonly SubCategory[] = ["discount", "fees", "other"]

export const BUDGET_SUB_CATEGORIES: readonly SubCategory[] = SUB_CATEGORIES.filter(
  (subCategory) => !NOT_BUDGETED.includes(subCategory)
)

export type Budget = {
  monthly: number | null
  bySubCategory: Partial<Record<SubCategory, number>>
}

export type BudgetSettings = Record<typeof BUDGET_MONTHLY_SETTING | typeof BUDGET_SUB_CATEGORIES_SETTING, string>

export type BudgetFormResult =
  | { success: true; data: Budget }
  | { success: false; errors: Record<string, string>; values: Record<string, string> }

export const BUDGET_MONTHLY_FIELD = "budget:monthly"

export function budgetFieldName(subCategory: SubCategory): string {
  return `budget:sub:${subCategory}`
}

function isBudgetSubCategory(value: string): value is SubCategory {
  return BUDGET_SUB_CATEGORIES.some((subCategory) => subCategory === value)
}

function isPositiveCents(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
}

function parseMonthly(raw: string | undefined): number | null {
  if (!raw || !/^\d+$/.test(raw.trim())) return null
  const cents = Number(raw.trim())
  return isPositiveCents(cents) ? cents : null
}

function parseBySubCategory(raw: string | undefined): Partial<Record<SubCategory, number>> {
  if (!raw) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return {}
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {}

  const result: Partial<Record<SubCategory, number>> = {}
  for (const [key, value] of Object.entries(parsed)) {
    if (isBudgetSubCategory(key) && isPositiveCents(value)) result[key] = value
  }
  return result
}

export function parseBudget(settings: Record<string, string | undefined>): Budget {
  return {
    monthly: parseMonthly(settings[BUDGET_MONTHLY_SETTING]),
    bySubCategory: parseBySubCategory(settings[BUDGET_SUB_CATEGORIES_SETTING]),
  }
}

export function formatBudgetForSettings(budget: Budget): BudgetSettings {
  const bySubCategory = Object.fromEntries(
    BUDGET_SUB_CATEGORIES.flatMap((subCategory) => {
      const cents = budget.bySubCategory[subCategory]
      return isPositiveCents(cents) ? [[subCategory, cents]] : []
    })
  )
  return {
    [BUDGET_MONTHLY_SETTING]: isPositiveCents(budget.monthly) ? String(budget.monthly) : "",
    [BUDGET_SUB_CATEGORIES_SETTING]: Object.keys(bySubCategory).length ? JSON.stringify(bySubCategory) : "",
  }
}

export function centsToAmountInput(cents: number | null | undefined): string {
  if (!isPositiveCents(cents)) return ""
  const whole = Math.floor(cents / 100)
  const fraction = cents % 100
  return fraction ? `${whole}.${String(fraction).padStart(2, "0")}` : String(whole)
}

// blank is "no budget"; a typed amount must be a positive number with at most two decimals
export function parseAmountInput(raw: string): { cents: number | null } | { error: string } {
  const value = raw.replace(/[\s,]/g, "").replace(/^\$/, "")
  if (!value) return { cents: null }
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value)
  if (!match) return { error: "Enter an amount like 1700 or 1700.50" }
  const cents = Number(match[1]) * 100 + Number((match[2] ?? "").padEnd(2, "0"))
  if (!Number.isSafeInteger(cents)) return { error: "That amount is too large" }
  if (cents <= 0) return { error: "Enter an amount above 0, or leave it blank for no budget" }
  return { cents }
}

export function budgetFromForm(entries: Iterable<[string, unknown]>): BudgetFormResult {
  const values: Record<string, string> = {}
  for (const [name, value] of entries) {
    if (name.startsWith("budget:") && typeof value === "string") values[name] = value
  }

  const errors: Record<string, string> = {}
  const budget: Budget = { monthly: null, bySubCategory: {} }

  const monthly = parseAmountInput(values[BUDGET_MONTHLY_FIELD] ?? "")
  if ("error" in monthly) errors[BUDGET_MONTHLY_FIELD] = monthly.error
  else budget.monthly = monthly.cents

  for (const subCategory of BUDGET_SUB_CATEGORIES) {
    const field = budgetFieldName(subCategory)
    const amount = parseAmountInput(values[field] ?? "")
    if ("error" in amount) errors[field] = amount.error
    else if (amount.cents !== null) budget.bySubCategory[subCategory] = amount.cents
  }

  if (Object.keys(errors).length) return { success: false, errors, values }
  return { success: true, data: budget }
}

export type PaceStatus = "under" | "on-pace" | "over-pace" | "over"

export type MonthPace = {
  spent: number
  budget: number
  left: number
  fractionOfMonth: number
  expectedByToday: number
  projectedMonthEnd: number
  status: PaceStatus
}

export type SubCategoryPace = MonthPace & { subCategory: SubCategory }

export type BudgetMonth = MonthSpend & { budget: number | null; overBudget: boolean }

// below this share of the expected spend so far the month counts as under pace rather than on it
const ON_PACE_FROM = 0.9

function daysInMonth(month: string): number {
  const [year, index] = month.split("-").map(Number)
  return new Date(Date.UTC(year, index, 0)).getUTCDate()
}

// today counts as a whole day, so day 1 already expects a day's share and the last day expects the full budget
export function monthPace(spentCents: number, budgetCents: number, today: Date): MonthPace {
  const day = aucklandDay(today)
  const fractionOfMonth = Number(day.slice(8, 10)) / daysInMonth(day.slice(0, 7))
  const expectedByToday = Math.round(budgetCents * fractionOfMonth)
  const status: PaceStatus =
    spentCents > budgetCents
      ? "over"
      : spentCents > expectedByToday
        ? "over-pace"
        : spentCents >= expectedByToday * ON_PACE_FROM
          ? "on-pace"
          : "under"
  return {
    spent: spentCents,
    budget: budgetCents,
    left: budgetCents - spentCents,
    fractionOfMonth,
    expectedByToday,
    projectedMonthEnd: Math.round(spentCents / fractionOfMonth),
    status,
  }
}

// sub-category spend comes from the same buckets as /insights, limited to the current Auckland month
export function subCategoryPaces(
  transactions: SpendTransaction[],
  items: SpendItem[],
  currency: string,
  budget: Budget,
  today: Date
): SubCategoryPace[] {
  const budgeted = BUDGET_SUB_CATEGORIES.flatMap((subCategory) => {
    const cents = budget.bySubCategory[subCategory]
    return isPositiveCents(cents) ? [{ subCategory, cents }] : []
  })
  if (!budgeted.length) return []
  const month = aucklandMonth(today)
  const spend = spendBySubCategory(inMonthRange(transactions, { from: month, to: month }), items, currency)
  return budgeted.map(({ subCategory, cents }) => ({
    subCategory,
    ...monthPace(spend.find((entry) => entry.subCategory === subCategory)?.cents ?? 0, cents, today),
  }))
}

export function budgetByMonth(months: MonthSpend[], budget: Budget): BudgetMonth[] {
  const monthly = isPositiveCents(budget.monthly) ? budget.monthly : null
  return months.map((month) => ({ ...month, budget: monthly, overBudget: monthly !== null && month.cents > monthly }))
}

export function hasSubCategoryBudget(budget: Budget): boolean {
  return BUDGET_SUB_CATEGORIES.some((subCategory) => isPositiveCents(budget.bySubCategory[subCategory]))
}

export const PACE_LABELS: Record<PaceStatus, string> = {
  under: "Under pace",
  "on-pace": "On pace",
  "over-pace": "Ahead of pace",
  over: "Over budget",
}
