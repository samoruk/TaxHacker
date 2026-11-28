import { describe, expect, it } from "vitest"
import { archivedDate, itemsFromBackupRows, itemsToBackupRows, StoredItem } from "@/lib/items/backup-rows"

const RASPBERRIES: StoredItem = {
  name: "RASPBERRIES 125G",
  description: null,
  subCategory: "fruit",
  quantity: 2,
  unit: "each",
  unitPrice: 399,
  total: 798,
  productName: "Raspberries",
  packSize: 125,
  packUnit: "g",
  createdAt: new Date("2025-04-10T01:02:03.000Z"),
}

const GARLIC: StoredItem = {
  name: "GARLIC",
  description: "loose",
  subCategory: null,
  quantity: 0.095,
  unit: "kg",
  unitPrice: 5000,
  total: 475,
  productName: null,
  packSize: null,
  packUnit: null,
}

describe("itemsToBackupRows / itemsFromBackupRows", () => {
  it("round-trips a transaction's items through the archive JSON", () => {
    const json = JSON.parse(JSON.stringify(itemsToBackupRows([RASPBERRIES, GARLIC])))
    expect(json[0]).toMatchObject({ total: 798, unitPrice: 399, productName: "Raspberries", packSize: 125 })
    expect(json[0].createdAt).toBe("2025-04-10T01:02:03.000Z")
    expect(json[1].createdAt).toBeNull()

    expect(itemsFromBackupRows(json)).toEqual([{ ...RASPBERRIES }, { ...GARLIC, createdAt: undefined }])
  })

  it("returns undefined for an old row without items", () => {
    expect(itemsFromBackupRows(undefined)).toBeUndefined()
    expect(itemsFromBackupRows(null)).toBeUndefined()
    expect(itemsFromBackupRows("[]")).toBeUndefined()
  })

  it("exports an empty list for a transaction without item rows", () => {
    expect(itemsToBackupRows([])).toEqual([])
    expect(itemsToBackupRows(undefined)).toEqual([])
    expect(itemsFromBackupRows([])).toEqual([])
  })

  it("drops rows without a name and repairs malformed values", () => {
    const restored = itemsFromBackupRows([
      null,
      { total: 100 },
      {
        name: "MILK",
        quantity: "2",
        total: "450.4",
        unitPrice: "abc",
        packSize: 2000,
        packUnit: "oz",
        createdAt: "not a date",
      },
    ])
    expect(restored).toEqual([
      {
        name: "MILK",
        description: null,
        subCategory: null,
        quantity: 2,
        unit: null,
        unitPrice: null,
        total: 450,
        productName: null,
        packSize: null,
        packUnit: null,
        createdAt: undefined,
      },
    ])
  })

  it("leaves a missing quantity to the column default", () => {
    expect(itemsFromBackupRows([{ name: "BREAD" }])?.[0].quantity).toBeUndefined()
  })
})

describe("archivedDate", () => {
  it("keeps a valid archived date", () => {
    expect(archivedDate(new Date("2025-03-01T10:00:00.000Z"))).toEqual(new Date("2025-03-01T10:00:00.000Z"))
    expect(archivedDate("2025-03-01T10:00:00+13:00")).toEqual(new Date("2025-02-28T21:00:00.000Z"))
  })

  it("drops a missing or invalid date so the column default applies", () => {
    expect(archivedDate(null)).toBeUndefined()
    expect(archivedDate(undefined)).toBeUndefined()
    expect(archivedDate("not a date")).toBeUndefined()
    expect(archivedDate(new Date("nope"))).toBeUndefined()
    expect(archivedDate(1740000000000)).toBeUndefined()
  })
})
