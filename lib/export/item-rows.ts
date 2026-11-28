import { pricePerBaseUnit } from "@/lib/items/parse"

export type ItemExportTransaction = {
  id: string
  issuedAt: Date | null
  merchant: string | null
  category: string | null
  project: string | null
  currencyCode: string | null
}

export type ItemExportItem = {
  transactionId: string
  name: string
  productName: string | null
  quantity: number | null
  unit: string | null
  unitPrice: number | null
  total: number | null
  packSize: number | null
  packUnit: string | null
}

export type ItemCsvCell = string | number

export const ITEM_CSV_HEADERS = [
  "Date",
  "Merchant",
  "Transaction ID",
  "Category",
  "Project",
  "Item name",
  "Product name",
  "Quantity",
  "Unit",
  "Pack size",
  "Pack unit",
  "Unit price",
  "Total",
  "Currency",
  "Price per kg/L/each",
  "Price per",
]

const TIME_ZONE = "Pacific/Auckland"
// tab, CR, LF and the full-width = + - @ are formula triggers in some spreadsheet apps too
const FORMULA_START = /^[=+\-@\t\r\n＝＋－＠]/

export function escapeCsvText(value: string | null | undefined): string {
  const text = value ?? ""
  return FORMULA_START.test(text) ? `'${text}` : text
}

// money columns are formatted numbers, never escaped, so a discount of -1.50 stays a number in a spreadsheet
function money(cents: number | null | undefined): ItemCsvCell {
  return typeof cents === "number" && Number.isFinite(cents) ? (cents / 100).toFixed(2) : ""
}

function number(value: number | null | undefined): ItemCsvCell {
  return typeof value === "number" && Number.isFinite(value) ? value : ""
}

function isoDay(date: Date | null): string {
  return date && !Number.isNaN(date.getTime()) ? date.toISOString().slice(0, 10) : ""
}

export function buildItemRows(transactions: ItemExportTransaction[], items: ItemExportItem[]): ItemCsvCell[][] {
  const byTransaction = new Map<string, ItemExportItem[]>()
  for (const item of items) {
    const list = byTransaction.get(item.transactionId)
    if (list) list.push(item)
    else byTransaction.set(item.transactionId, [item])
  }

  return transactions.flatMap((transaction) =>
    (byTransaction.get(transaction.id) ?? []).map((item) => {
      const price = pricePerBaseUnit(item)
      return [
        isoDay(transaction.issuedAt),
        escapeCsvText(transaction.merchant),
        escapeCsvText(transaction.id),
        escapeCsvText(transaction.category),
        escapeCsvText(transaction.project),
        escapeCsvText(item.name),
        escapeCsvText(item.productName),
        number(item.quantity),
        escapeCsvText(item.unit),
        number(item.packSize),
        escapeCsvText(item.packUnit),
        money(item.unitPrice),
        money(item.total),
        escapeCsvText(transaction.currencyCode),
        money(price?.cents),
        price?.per ?? "",
      ]
    })
  )
}

export function itemsCsvFilename(now: Date): string {
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now)
  return `items-${day}.csv`
}
