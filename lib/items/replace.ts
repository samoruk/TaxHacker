import type { EnrichedItem } from "@/lib/items/enrich"
import type { Prisma } from "@prisma/client"

export function toItemRow(item: EnrichedItem): Prisma.TransactionItemCreateWithoutTransactionInput {
  return {
    name: item.name,
    description: item.description,
    subCategory: item.subCategory,
    quantity: item.quantity ?? undefined,
    unit: item.unit,
    unitPrice: item.unitPrice,
    total: item.total,
    productName: item.productName,
    packSize: item.packSize,
    packUnit: item.packUnit,
  }
}

// only items change: vat and every other extra field the user saved stay as they are
export function mergeExtraItems(extra: unknown, items: unknown[]): Record<string, unknown> {
  const base = extra && typeof extra === "object" && !Array.isArray(extra) ? (extra as Record<string, unknown>) : {}
  return { ...base, items }
}
