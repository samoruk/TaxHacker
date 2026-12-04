import { describe, expect, it } from "vitest"
import { enrichItem, enrichItems, PRODUCT_NAME_MAX } from "@/lib/items/enrich"

describe("enrichItem", () => {
  it("keeps valid model values", () => {
    const item = enrichItem({
      name: "RASPBERRIES 125G",
      quantity: 2,
      total: 798,
      productName: "Fresh Raspberries",
      packSize: 250,
      packUnit: "g",
    })
    expect(item).toMatchObject({ productName: "Fresh Raspberries", packSize: 250, packUnit: "g" })
  })

  it("falls back to the parser when the model left the values empty", () => {
    const item = enrichItem({ name: "FORTUNE FAVOURS MYSTIC HAZY 6X330ML", quantity: 1, total: 2499 })
    expect(item).toMatchObject({ productName: "Fortune Favours Mystic Hazy", packSize: 1980, packUnit: "ml" })

    const nulls = enrichItem({ name: "RASPBERRIES 125G", productName: null, packSize: null, packUnit: null })
    expect(nulls).toMatchObject({ productName: "Raspberries", packSize: 125, packUnit: "g" })
  })

  it("replaces invalid model values with parser values", () => {
    const item = enrichItem({
      name: "OTAKI VALLEY FREE RANGE EGGS 12/12PK",
      productName: "   ",
      packSize: 0,
      packUnit: "each",
    })
    expect(item).toMatchObject({ productName: "Otaki Valley Free Range Eggs", packSize: 12, packUnit: "each" })

    expect(enrichItem({ name: "RASPBERRIES 125G", packSize: 3, packUnit: "oz" })).toMatchObject({
      packSize: 125,
      packUnit: "g",
    })
    expect(enrichItem({ name: "RASPBERRIES 125G", packSize: Number.NaN, packUnit: "g" })).toMatchObject({
      packSize: 125,
      packUnit: "g",
    })
  })

  it("passes the quantity to the parser so a whole number of kg is never priced per kg", () => {
    const beans = enrichItem({ name: "EVEREST BLISS COFFEE BEANS", unit: "kg", quantity: 2, total: 1798 })
    expect(beans).toMatchObject({ packSize: null, packUnit: null })
    const apples = enrichItem({ name: "APPLES GRANNY SMITH", unit: "kg", quantity: 0.695, total: 312 })
    expect(apples).toMatchObject({ packSize: 1000, packUnit: "g" })
  })

  it("passes the total to the parser so a misread 0.125 g line gets no pack", () => {
    const raspberries = enrichItem({ name: "Raspberries", unit: "g", quantity: 0.125, total: 699 })
    expect(raspberries).toMatchObject({ packSize: null, packUnit: null, unitPrice: 5592 })
  })

  it("leaves the pack null when neither the model nor the parser knows it", () => {
    expect(enrichItem({ name: "BAKERY ITEM" })).toMatchObject({
      productName: "Bakery Item",
      packSize: null,
      packUnit: null,
    })
  })

  it("trims and caps the model product name", () => {
    expect(enrichItem({ name: "X", productName: "  Mystic   Hazy  " }).productName).toBe("Mystic Hazy")
    expect(enrichItem({ name: "X", productName: "a".repeat(200) }).productName).toHaveLength(PRODUCT_NAME_MAX)
  })

  it("fills unitPrice in cents from total and quantity", () => {
    expect(enrichItem({ name: "GARLIC", unit: "kg", quantity: 0.095, total: 475 }).unitPrice).toBe(5000)
    expect(enrichItem({ name: "MILK", quantity: 3, total: 1000 }).unitPrice).toBe(333)
  })

  it("keeps a given unitPrice", () => {
    expect(enrichItem({ name: "MILK", quantity: 3, total: 1000, unitPrice: 350 }).unitPrice).toBe(350)
  })

  it("leaves unitPrice null for quantity 0 or a missing total", () => {
    expect(enrichItem({ name: "MILK", quantity: 0, total: 1000 }).unitPrice).toBeNull()
    expect(enrichItem({ name: "MILK", quantity: -1, total: 1000 }).unitPrice).toBeNull()
    expect(enrichItem({ name: "MILK", quantity: 2 }).unitPrice).toBeNull()
  })

  it("keeps the other item fields", () => {
    const item = enrichItem({
      name: "MILK",
      description: "2L",
      subCategory: "dairy",
      unit: "each",
      quantity: 1,
      total: 450,
    })
    expect(item).toMatchObject({
      name: "MILK",
      description: "2L",
      subCategory: "dairy & eggs",
      unit: "each",
      quantity: 1,
      total: 450,
    })
  })
  it("normalises the sub-category to the fixed list", () => {
    expect(enrichItem({ name: "SALMON", subCategory: "Fish" }).subCategory).toBe("meat & seafood")
    expect(enrichItem({ name: "MILK", subCategory: "dairy & eggs" }).subCategory).toBe("dairy & eggs")
    expect(enrichItem({ name: "PEN", subCategory: "stationery" }).subCategory).toBe("other")
    expect(enrichItem({ name: "MILK", subCategory: "  " }).subCategory).toBeNull()
    expect(enrichItem({ name: "MILK" }).subCategory).toBeNull()
  })
})

describe("enrichItems", () => {
  it("enriches every named item and drops entries that cannot become rows", () => {
    const items = enrichItems([
      { name: "RASPBERRIES 125G" },
      null,
      "x",
      [],
      { total: 100 },
      { name: "MILK", subCategory: "dairy" },
    ])
    expect(items.map((item) => item.name)).toEqual(["RASPBERRIES 125G", "MILK"])
    expect(items[0]).toMatchObject({ packSize: 125, packUnit: "g" })
    expect(items[1].subCategory).toBe("dairy & eggs")
  })

  it("returns an empty list for anything but an array", () => {
    expect(enrichItems(undefined)).toEqual([])
    expect(enrichItems("[]")).toEqual([])
  })
})
