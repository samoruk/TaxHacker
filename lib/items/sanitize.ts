import { ITEM_TEXT_LIMITS } from "@/forms/transaction-items"

export type SanitizedItem = Record<string, unknown> & {
  name: string
  description?: string
  subCategory?: string
  unit?: string
  productName?: string
}

function truncateText(value: unknown, limit: number): string | undefined {
  return typeof value === "string" ? value.slice(0, limit) : undefined
}

// model items are fixed up to what the save schema accepts instead of failing the whole save
export function sanitizeItems(value: unknown): SanitizedItem[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return []
    const { name, description, subCategory, unit, productName, ...rest } = item as Record<string, unknown>
    const trimmedName = typeof name === "string" ? name.trim().slice(0, ITEM_TEXT_LIMITS.name) : ""
    if (!trimmedName) return []
    return [
      {
        ...rest,
        name: trimmedName,
        description: truncateText(description, ITEM_TEXT_LIMITS.description),
        subCategory: truncateText(subCategory, ITEM_TEXT_LIMITS.subCategory),
        unit: truncateText(unit, ITEM_TEXT_LIMITS.unit),
        productName: truncateText(productName, ITEM_TEXT_LIMITS.productName),
      },
    ]
  })
}
