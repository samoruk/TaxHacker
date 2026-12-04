export const SUB_CATEGORIES = [
  "fresh produce",
  "meat & seafood",
  "dairy & eggs",
  "bakery",
  "deli",
  "pantry",
  "frozen",
  "snacks & sweets",
  "drinks",
  "alcohol",
  "household",
  "personal care",
  "baby",
  "health",
  "discount",
  "fees",
  "other",
] as const

export type SubCategory = (typeof SUB_CATEGORIES)[number]

// free-text values the model wrote before the list existed (live DB, 2026-12-05)
const SYNONYMS: Record<string, SubCategory> = {
  vegetables: "fresh produce",
  dairy: "dairy & eggs",
  meat: "meat & seafood",
  seafood: "meat & seafood",
  fish: "meat & seafood",
  protein: "meat & seafood",
  proteins: "meat & seafood",
  grocery: "pantry",
  baking: "pantry",
  nuts: "pantry",
  "canned goods": "pantry",
  "canned fish": "pantry",
  breakfast: "pantry",
  oils: "pantry",
  "cooking oil": "pantry",
  broth: "pantry",
  grains: "pantry",
  condiments: "pantry",
  "dry goods": "pantry",
  snacks: "snacks & sweets",
  confectionery: "snacks & sweets",
  desserts: "snacks & sweets",
  beverage: "drinks",
  beverages: "drinks",
  "frozen fruit": "frozen",
  "cleaning supplies": "household",
  "baby care": "baby",
  others: "other",
}

export function isSubCategory(value: unknown): value is SubCategory {
  return SUB_CATEGORIES.some((subCategory) => subCategory === value)
}

export function normalizeSubCategory(value: unknown): SubCategory | null {
  if (typeof value !== "string") return null
  const key = value.replace(/\s+/g, " ").trim().toLowerCase()
  if (!key) return null
  if (isSubCategory(key)) return key
  return Object.hasOwn(SYNONYMS, key) ? SYNONYMS[key] : "other"
}
