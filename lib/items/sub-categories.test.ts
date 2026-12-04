import { describe, expect, it } from "vitest"
import { isSubCategory, normalizeSubCategory, SUB_CATEGORIES } from "@/lib/items/sub-categories"

// the 38 free-text values in the live DB on 2026-12-05 and where each one lands
const LIVE_VALUES: [string, string][] = [
  ["fresh produce", "fresh produce"],
  ["vegetables", "fresh produce"],
  ["dairy", "dairy & eggs"],
  ["meat", "meat & seafood"],
  ["seafood", "meat & seafood"],
  ["fish", "meat & seafood"],
  ["protein", "meat & seafood"],
  ["proteins", "meat & seafood"],
  ["pantry", "pantry"],
  ["grocery", "pantry"],
  ["baking", "pantry"],
  ["nuts", "pantry"],
  ["canned goods", "pantry"],
  ["canned fish", "pantry"],
  ["breakfast", "pantry"],
  ["oils", "pantry"],
  ["cooking oil", "pantry"],
  ["broth", "pantry"],
  ["grains", "pantry"],
  ["condiments", "pantry"],
  ["dry goods", "pantry"],
  ["snacks", "snacks & sweets"],
  ["confectionery", "snacks & sweets"],
  ["desserts", "snacks & sweets"],
  ["drinks", "drinks"],
  ["beverage", "drinks"],
  ["beverages", "drinks"],
  ["frozen fruit", "frozen"],
  ["household", "household"],
  ["cleaning supplies", "household"],
  ["baby care", "baby"],
  ["bakery", "bakery"],
  ["deli", "deli"],
  ["alcohol", "alcohol"],
  ["personal care", "personal care"],
  ["discount", "discount"],
  ["other", "other"],
  ["others", "other"],
]

describe("normalizeSubCategory", () => {
  it("maps each of the 38 live values", () => {
    expect(LIVE_VALUES).toHaveLength(38)
    expect(new Set(LIVE_VALUES.map(([from]) => from)).size).toBe(38)
    for (const [from, to] of LIVE_VALUES) {
      expect(normalizeSubCategory(from), from).toBe(to)
    }
  })

  it("passes every list member through unchanged", () => {
    for (const subCategory of SUB_CATEGORIES) {
      expect(normalizeSubCategory(subCategory)).toBe(subCategory)
    }
  })

  it("sends unknown values to other", () => {
    expect(normalizeSubCategory("stationery")).toBe("other")
    expect(normalizeSubCategory("constructor")).toBe("other")
    expect(normalizeSubCategory("toString")).toBe("other")
  })

  it("returns null for empty and non-string values", () => {
    expect(normalizeSubCategory("")).toBeNull()
    expect(normalizeSubCategory("   ")).toBeNull()
    expect(normalizeSubCategory(null)).toBeNull()
    expect(normalizeSubCategory(undefined)).toBeNull()
    expect(normalizeSubCategory(5)).toBeNull()
  })

  it("ignores case and extra spaces", () => {
    expect(normalizeSubCategory("  Dairy  ")).toBe("dairy & eggs")
    expect(normalizeSubCategory("CANNED   Goods")).toBe("pantry")
    expect(normalizeSubCategory("Meat & Seafood")).toBe("meat & seafood")
    expect(normalizeSubCategory("\tFresh\nProduce ")).toBe("fresh produce")
  })
})

describe("isSubCategory", () => {
  it("accepts only exact list members", () => {
    expect(isSubCategory("fees")).toBe(true)
    expect(isSubCategory("Fees")).toBe(false)
    expect(isSubCategory("dairy")).toBe(false)
    expect(isSubCategory(null)).toBe(false)
  })
})
