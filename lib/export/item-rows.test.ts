import { describe, expect, it } from "vitest"
import {
  buildItemRows,
  escapeCsvText,
  ITEM_CSV_HEADERS,
  ItemExportItem,
  ItemExportTransaction,
  itemsCsvFilename,
} from "@/lib/export/item-rows"

function transaction(overrides: Partial<ItemExportTransaction> & { id: string }): ItemExportTransaction {
  return {
    issuedAt: new Date("2025-03-14T00:00:00.000Z"),
    merchant: "Pak'nSave",
    category: "Groceries",
    project: "Home",
    currencyCode: "NZD",
    ...overrides,
  }
}

function item(overrides: Partial<ItemExportItem> & { transactionId: string; name: string }): ItemExportItem {
  return {
    productName: null,
    quantity: 1,
    unit: null,
    unitPrice: null,
    total: null,
    packSize: null,
    packUnit: null,
    ...overrides,
  }
}

describe("buildItemRows", () => {
  it("writes one row per item in the header's column order", () => {
    const rows = buildItemRows(
      [transaction({ id: "t1" })],
      [
        item({
          transactionId: "t1",
          name: "RASPBERRIES 125G",
          productName: "Raspberries",
          quantity: 2,
          unit: "each",
          unitPrice: 450,
          total: 900,
          packSize: 125,
          packUnit: "g",
        }),
        item({
          transactionId: "t1",
          name: "GARLIC",
          productName: "Garlic",
          quantity: 0.095,
          unit: "kg",
          unitPrice: 5000,
          total: 475,
          packSize: 1000,
          packUnit: "g",
        }),
      ]
    )
    expect(rows).toEqual([
      [
        "2025-03-14",
        "Pak'nSave",
        "t1",
        "Groceries",
        "Home",
        "RASPBERRIES 125G",
        "Raspberries",
        2,
        "each",
        125,
        "g",
        "4.50",
        "9.00",
        "NZD",
        "36.00",
        "kg",
      ],
      [
        "2025-03-14",
        "Pak'nSave",
        "t1",
        "Groceries",
        "Home",
        "GARLIC",
        "Garlic",
        0.095,
        "kg",
        1000,
        "g",
        "50.00",
        "4.75",
        "NZD",
        "50.00",
        "kg",
      ],
    ])
    expect(rows.every((row) => row.length === ITEM_CSV_HEADERS.length)).toBe(true)
  })

  it("keeps the transactions' order and skips transactions without items", () => {
    const rows = buildItemRows(
      [transaction({ id: "t2" }), transaction({ id: "empty" }), transaction({ id: "t1" })],
      [
        item({ transactionId: "t1", name: "A" }),
        item({ transactionId: "t2", name: "B" }),
        item({ transactionId: "t1", name: "C" }),
      ]
    )
    expect(rows.map((row) => [row[2], row[5]])).toEqual([
      ["t2", "B"],
      ["t1", "A"],
      ["t1", "C"],
    ])
    expect(buildItemRows([transaction({ id: "empty" })], [])).toEqual([])
  })

  it("ignores items of transactions outside the export", () => {
    expect(buildItemRows([transaction({ id: "t1" })], [item({ transactionId: "other", name: "X" })])).toEqual([])
  })

  it("leaves pack and price per unit empty when the pack is unknown", () => {
    const [row] = buildItemRows(
      [transaction({ id: "t1" })],
      [item({ transactionId: "t1", name: "BANANAS", quantity: 1, total: 399 })]
    )
    expect(row.slice(7)).toEqual([1, "", "", "", "", "3.99", "NZD", "", ""])
  })

  it("keeps a discount line's negative total as a number and gives it no unit price", () => {
    const [row] = buildItemRows(
      [transaction({ id: "t1" })],
      [item({ transactionId: "t1", name: "-DISCOUNT", total: -150, unitPrice: -150, packSize: 12, packUnit: "each" })]
    )
    expect(row[5]).toBe("'-DISCOUNT")
    expect(row[11]).toBe("-1.50")
    expect(row[12]).toBe("-1.50")
    expect(row[14]).toBe("")
    expect(row[15]).toBe("")
  })

  it("writes each transaction's own currency and empty cells for missing values", () => {
    const rows = buildItemRows(
      [
        transaction({ id: "t1", currencyCode: "AUD", merchant: null, category: null, project: null, issuedAt: null }),
        transaction({ id: "t2", currencyCode: null }),
      ],
      [
        item({ transactionId: "t1", name: "MILK 1L", quantity: null, total: 300, packSize: 1000, packUnit: "ml" }),
        item({ transactionId: "t2", name: "MILK 1L", total: 300, packSize: 1000, packUnit: "ml" }),
      ]
    )
    expect(rows[0].slice(0, 5)).toEqual(["", "", "t1", "", ""])
    expect(rows[0][7]).toBe("")
    expect(rows[0][13]).toBe("AUD")
    expect(rows[0][14]).toBe("")
    expect(rows[1][13]).toBe("")
    expect(rows[1].slice(14)).toEqual(["3.00", "L"])
  })
})

describe("escapeCsvText", () => {
  it("prefixes text that a spreadsheet would read as a formula", () => {
    expect(escapeCsvText('=HYPERLINK("http://x")')).toBe('\'=HYPERLINK("http://x")')
    expect(escapeCsvText("+64 21 000")).toBe("'+64 21 000")
    expect(escapeCsvText("-DISCOUNT")).toBe("'-DISCOUNT")
    expect(escapeCsvText("@SUM(A1)")).toBe("'@SUM(A1)")
    expect(escapeCsvText("\t=1")).toBe("'\t=1")
    expect(escapeCsvText("\r=1")).toBe("'\r=1")
    expect(escapeCsvText("\n=1")).toBe("'\n=1")
  })

  it("prefixes text starting with a full-width formula initiator", () => {
    expect(escapeCsvText("＝1+1")).toBe("'＝1+1")
    expect(escapeCsvText("＋64")).toBe("'＋64")
    expect(escapeCsvText("－DISCOUNT")).toBe("'－DISCOUNT")
    expect(escapeCsvText("＠SUM(A1)")).toBe("'＠SUM(A1)")
    expect(escapeCsvText("MILK ＝ 2L")).toBe("MILK ＝ 2L")
  })

  it("leaves ordinary text alone", () => {
    expect(escapeCsvText("MILK 2L")).toBe("MILK 2L")
    expect(escapeCsvText("A=B")).toBe("A=B")
    expect(escapeCsvText("")).toBe("")
    expect(escapeCsvText(null)).toBe("")
  })

  it("escapes text columns of a row but not its numbers", () => {
    const [row] = buildItemRows(
      [transaction({ id: "t1", merchant: "=cmd|' /C calc'!A0", category: "@evil", project: "+proj" })],
      [item({ transactionId: "t1", name: "=1+1", productName: "-x", unit: "@kg", quantity: -1, total: -250 })]
    )
    expect(row.slice(1, 9)).toEqual(["'=cmd|' /C calc'!A0", "t1", "'@evil", "'+proj", "'=1+1", "'-x", -1, "'@kg"])
    expect(row[12]).toBe("-2.50")
  })
})

describe("itemsCsvFilename", () => {
  it("names the file after the Auckland calendar day", () => {
    expect(itemsCsvFilename(new Date("2025-03-14T10:00:00.000Z"))).toBe("items-2025-03-14.csv")
    expect(itemsCsvFilename(new Date("2025-03-14T12:30:00.000Z"))).toBe("items-2025-03-15.csv")
  })
})
