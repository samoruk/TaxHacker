import { describe, expect, it } from "vitest"
import { ITEM_TEXT_LIMITS } from "@/forms/transaction-items"
import { sanitizeItems } from "./sanitize"

describe("sanitizeItems", () => {
  it("returns an empty list for anything but an array", () => {
    expect(sanitizeItems(undefined)).toEqual([])
    expect(sanitizeItems(null)).toEqual([])
    expect(sanitizeItems("[]")).toEqual([])
    expect(sanitizeItems({ name: "Milk" })).toEqual([])
  })

  it("drops entries that are not objects or have no usable name", () => {
    const items = sanitizeItems([null, 3, "Milk", ["Milk"], {}, { name: 5 }, { name: "   " }, { name: " Milk " }])
    expect(items).toHaveLength(1)
    expect(items[0].name).toBe("Milk")
  })

  it("truncates text fields to the save limits", () => {
    const long = "x".repeat(500)
    const [item] = sanitizeItems([{ name: long, description: long, subCategory: long, unit: long, productName: long }])
    expect(item.name).toHaveLength(ITEM_TEXT_LIMITS.name)
    expect(item.description).toHaveLength(ITEM_TEXT_LIMITS.description)
    expect(item.subCategory).toHaveLength(ITEM_TEXT_LIMITS.subCategory)
    expect(item.unit).toHaveLength(ITEM_TEXT_LIMITS.unit)
    expect(item.productName).toHaveLength(ITEM_TEXT_LIMITS.productName)
  })

  it("turns non-string text values into undefined", () => {
    const [item] = sanitizeItems([{ name: "Milk", description: 1, subCategory: null, unit: {}, productName: null }])
    expect(item.description).toBeUndefined()
    expect(item.subCategory).toBeUndefined()
    expect(item.unit).toBeUndefined()
    expect(item.productName).toBeUndefined()
  })

  it("passes the other values through untouched", () => {
    const [item] = sanitizeItems([{ name: "Milk", quantity: 2, total: 4.5, packSize: 2000, packUnit: "ml" }])
    expect(item).toMatchObject({ name: "Milk", quantity: 2, total: 4.5, packSize: 2000, packUnit: "ml" })
  })
})
