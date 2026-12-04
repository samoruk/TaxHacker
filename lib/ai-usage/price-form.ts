import { MODEL_PRICES, ModelPrice, PriceOverrides, stripDateSuffix } from "@/ai/pricing"

export const PRICE_FIELDS = ["input", "output", "cacheRead", "cacheWrite"] as const

export type PriceField = (typeof PRICE_FIELDS)[number]

export type StoredPrice = Pick<ModelPrice, "input" | "output"> & Partial<Pick<ModelPrice, "cacheRead" | "cacheWrite">>

export type PriceFormResult = { success: true; data: Record<string, StoredPrice> } | { success: false; error: string }

const PREFIX = "price:"

export function priceFieldName(model: string, field: PriceField): string {
  return `${PREFIX}${model}:${field}`
}

// models seen in usage come first, so the ones that cost money are at the top of the form
export function priceFormModels(seen: string[], overrides: PriceOverrides): string[] {
  const models = [
    ...seen.map((model) => stripDateSuffix(model.trim())),
    ...Object.keys(overrides),
    ...Object.keys(MODEL_PRICES),
  ]
  return [...new Set(models.filter(Boolean))]
}

function parseField(name: string): { model: string; field: PriceField } | null {
  if (!name.startsWith(PREFIX)) return null
  const rest = name.slice(PREFIX.length)
  const split = rest.lastIndexOf(":")
  if (split <= 0) return null
  const model = rest.slice(0, split).trim()
  const field = rest.slice(split + 1) as PriceField
  return model && PRICE_FIELDS.includes(field) ? { model, field } : null
}

// a model with every input blank keeps the built-in price; blank cache prices fall back to the input price when read
export function priceOverridesFromForm(entries: Iterable<[string, unknown]>): PriceFormResult {
  const byModel = new Map<string, Partial<Record<PriceField, string>>>()
  for (const [name, value] of entries) {
    const parsed = parseField(name)
    if (!parsed || typeof value !== "string" || !value.trim()) continue
    byModel.set(parsed.model, { ...byModel.get(parsed.model), [parsed.field]: value.trim() })
  }

  const data: Record<string, StoredPrice> = {}
  for (const [model, fields] of byModel) {
    const price: Partial<Record<PriceField, number>> = {}
    for (const field of PRICE_FIELDS) {
      const raw = fields[field]
      if (raw === undefined) continue
      const value = Number(raw)
      if (!Number.isFinite(value) || value < 0) {
        return { success: false, error: `${model}: "${raw}" is not a price in US$ per million tokens` }
      }
      price[field] = value
    }
    if (price.input === undefined || price.output === undefined) {
      return { success: false, error: `${model}: an override needs both the input and the output price` }
    }
    data[model] = { ...price, input: price.input, output: price.output }
  }
  return { success: true, data }
}
