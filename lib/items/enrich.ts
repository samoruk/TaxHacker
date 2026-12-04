import { isPackUnit, normalizeProductName, PackUnit, parsePack } from "@/lib/items/parse"
import { normalizeSubCategory, SubCategory } from "@/lib/items/sub-categories"

export const PRODUCT_NAME_MAX = 128

// money is in cents here: enrichment runs after the form schema converted raw major units
export type ItemInput = {
  name: string
  description?: string | null
  subCategory?: string | null
  quantity?: number | null
  unit?: string | null
  unitPrice?: number | null
  total?: number | null
  productName?: string | null
  packSize?: number | null
  packUnit?: string | null
}

export type EnrichedItem = Omit<ItemInput, "subCategory" | "unitPrice" | "productName" | "packSize" | "packUnit"> & {
  subCategory: SubCategory | null
  unitPrice: number | null
  productName: string | null
  packSize: number | null
  packUnit: PackUnit | null
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

function productNameOf(item: ItemInput): string | null {
  const fromModel = typeof item.productName === "string" ? item.productName.replace(/\s+/g, " ").trim() : ""
  const name = fromModel || normalizeProductName(item.name)
  return name ? name.slice(0, PRODUCT_NAME_MAX) : null
}

function packOf(item: ItemInput): { packSize: number | null; packUnit: PackUnit | null } {
  if (isFiniteNumber(item.packSize) && item.packSize > 0 && isPackUnit(item.packUnit)) {
    return { packSize: item.packSize, packUnit: item.packUnit }
  }
  const parsed = parsePack(item.name, item.unit, item.quantity, item.total)
  return parsed ? { packSize: parsed.packSize, packUnit: parsed.packUnit } : { packSize: null, packUnit: null }
}

function unitPriceOf(item: ItemInput): number | null {
  if (isFiniteNumber(item.unitPrice)) return item.unitPrice
  if (isFiniteNumber(item.total) && isFiniteNumber(item.quantity) && item.quantity > 0) {
    return Math.round(item.total / item.quantity)
  }
  return null
}

export function enrichItem(item: ItemInput): EnrichedItem {
  return {
    ...item,
    subCategory: normalizeSubCategory(item.subCategory),
    unitPrice: unitPriceOf(item),
    productName: productNameOf(item),
    ...packOf(item),
  }
}

// write paths receive items as unknown JSON; entries without a name cannot become rows and are dropped
export function enrichItems(value: unknown): EnrichedItem[] {
  if (!Array.isArray(value)) return []
  return value
    .filter(
      (item): item is ItemInput =>
        !!item && typeof item === "object" && !Array.isArray(item) && typeof item.name === "string"
    )
    .map(enrichItem)
}
