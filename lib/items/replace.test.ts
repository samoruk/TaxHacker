import { describe, expect, it } from "vitest"
import { enrichItem } from "./enrich"
import { mergeExtraItems, toItemRow } from "./replace"

describe("mergeExtraItems", () => {
  const items = [{ name: "Milk", total: 450 }]

  it("replaces items and keeps vat and every other key", () => {
    const extra = { vat: 123, note2: "kept", items: [{ name: "Old", total: 100 }] }
    expect(mergeExtraItems(extra, items)).toEqual({ vat: 123, note2: "kept", items })
  })

  it("does not mutate the stored extra", () => {
    const extra = { vat: 123, items: [] }
    mergeExtraItems(extra, items)
    expect(extra).toEqual({ vat: 123, items: [] })
  })

  it("starts from an empty object when extra is null, an array or a scalar", () => {
    expect(mergeExtraItems(null, items)).toEqual({ items })
    expect(mergeExtraItems(undefined, items)).toEqual({ items })
    expect(mergeExtraItems([{ name: "Old" }], items)).toEqual({ items })
    expect(mergeExtraItems("text", items)).toEqual({ items })
  })

  it("writes an empty list when given one", () => {
    expect(mergeExtraItems({ vat: 1 }, [])).toEqual({ vat: 1, items: [] })
  })
})

describe("toItemRow", () => {
  it("maps an enriched item and leaves a null quantity to the column default", () => {
    const row = toItemRow(enrichItem({ name: "Milk 2L", quantity: null, total: 450, subCategory: "dairy" }))
    expect(row).toMatchObject({ name: "Milk 2L", total: 450, subCategory: "dairy & eggs", quantity: undefined })
  })
})
