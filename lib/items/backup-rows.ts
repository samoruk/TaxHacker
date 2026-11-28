import { isPackUnit, PackUnit } from "@/lib/items/parse"

// money is in cents, as stored in transactionitems
export type BackupItemRow = {
  name: string
  description: string | null
  subCategory: string | null
  quantity: number
  unit: string | null
  unitPrice: number | null
  total: number | null
  productName: string | null
  packSize: number | null
  packUnit: string | null
  createdAt: string | null
}

export type StoredItem = {
  name: string
  description: string | null
  subCategory: string | null
  quantity: number
  unit: string | null
  unitPrice: number | null
  total: number | null
  productName: string | null
  packSize: number | null
  packUnit: string | null
  createdAt?: Date | string | null
}

export type RestoredItem = {
  name: string
  description: string | null
  subCategory: string | null
  quantity?: number
  unit: string | null
  unitPrice: number | null
  total: number | null
  productName: string | null
  packSize: number | null
  packUnit: PackUnit | null
  createdAt?: Date
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null
}

function finite(value: unknown): number | null {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value
  return typeof number === "number" && Number.isFinite(number) ? number : null
}

function cents(value: unknown): number | null {
  const number = finite(value)
  return number === null ? null : Math.round(number)
}

export function archivedDate(value: unknown): Date | undefined {
  if (!(value instanceof Date) && typeof value !== "string") return undefined
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? undefined : parsed
}

function isoString(value: Date | string | null | undefined): string | null {
  return archivedDate(value)?.toISOString() ?? null
}

export function itemsToBackupRows(items: StoredItem[] | null | undefined): BackupItemRow[] {
  return (items ?? []).map((item) => ({
    name: item.name,
    description: item.description,
    subCategory: item.subCategory,
    quantity: item.quantity,
    unit: item.unit,
    unitPrice: item.unitPrice,
    total: item.total,
    productName: item.productName,
    packSize: item.packSize,
    packUnit: item.packUnit,
    createdAt: isoString(item.createdAt),
  }))
}

// undefined means the archive predates nested items: the transaction restores without them
export function itemsFromBackupRows(value: unknown): RestoredItem[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value
    .filter((row): row is Record<string, unknown> => isPlainObject(row) && typeof row.name === "string")
    .map((row) => {
      const quantity = finite(row.quantity)
      const packSize = finite(row.packSize)
      const pack = packSize !== null && packSize > 0 && isPackUnit(row.packUnit)
      return {
        name: row.name as string,
        description: text(row.description),
        subCategory: text(row.subCategory),
        quantity: quantity ?? undefined,
        unit: text(row.unit),
        unitPrice: cents(row.unitPrice),
        total: cents(row.total),
        productName: text(row.productName),
        packSize: pack ? packSize : null,
        packUnit: pack ? (row.packUnit as PackUnit) : null,
        createdAt: archivedDate(row.createdAt),
      }
    })
}
