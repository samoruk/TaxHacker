import type { AiUsageBreakdown } from "./usage"

// US$ per million tokens; cacheWrite is the 5-minute ephemeral write
export type ModelPrice = {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

export type PriceOverrides = Record<string, ModelPrice>

export const AI_MODEL_PRICES_SETTING = "ai_model_prices"

// source: claude-api skill (Current Models cached 2026-11-03, models.md, prompt-caching.md Economics), 2026-12-05
export const MODEL_PRICES: Record<string, ModelPrice> = {
  "claude-fable-5-2": { input: 8, output: 40, cacheRead: 0.2, cacheWrite: 10 },
  "claude-fable-5-1": { input: 10, output: 50, cacheRead: 0.25, cacheWrite: 12.5 },
  "claude-fable-5": { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
  "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  "claude-opus-5": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-8": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-7": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-opus-4-6": { input: 5, output: 25, cacheRead: 0.5, cacheWrite: 6.25 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  "claude-sonnet-5": { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  "claude-sonnet-4-6": { input: 3, output: 15, cacheRead: 0.3, cacheWrite: 3.75 },
  // the up-to-100k-token prompt tier; receipt prompts stay far below it
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  "claude-haiku-4-5": { input: 1, output: 5, cacheRead: 0.1, cacheWrite: 1.25 },
}

const DATE_SUFFIX = /-(\d{8}|\d{4}-\d{2}-\d{2})$/

export function stripDateSuffix(model: string): string {
  return model.replace(DATE_SUFFIX, "")
}

function own(prices: Record<string, ModelPrice>, model: string): ModelPrice | undefined {
  return Object.hasOwn(prices, model) ? prices[model] : undefined
}

export function priceFor(model: string, overrides: PriceOverrides = {}): ModelPrice | null {
  const exact = model.trim()
  if (!exact) return null
  const base = stripDateSuffix(exact)
  return own(overrides, exact) ?? own(overrides, base) ?? own(MODEL_PRICES, exact) ?? own(MODEL_PRICES, base) ?? null
}

// tokens × US$ per million = micro-dollars, so the sum needs no scaling
export function costMicroUsd(usage: AiUsageBreakdown, price: ModelPrice | null): number | null {
  if (!price) return null
  const cost =
    usage.inputTokens * price.input +
    usage.outputTokens * price.output +
    usage.cacheReadTokens * price.cacheRead +
    usage.cacheWriteTokens * price.cacheWrite
  return Math.round(cost)
}

function priceNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null
}

// cache prices are optional in an override and fall back to the input price, so a missing one never undercharges reads
export function parsePriceOverrides(value: string | null | undefined): PriceOverrides {
  let parsed: unknown
  try {
    parsed = JSON.parse(value ?? "")
  } catch {
    return {}
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {}
  const overrides = new Map<string, ModelPrice>()
  for (const [key, entry] of Object.entries(parsed)) {
    const model = key.trim()
    if (!model || !entry || typeof entry !== "object" || Array.isArray(entry)) continue
    const fields = entry as Record<string, unknown>
    const input = priceNumber(fields.input)
    const output = priceNumber(fields.output)
    if (input === null || output === null) continue
    overrides.set(model, {
      input,
      output,
      cacheRead: priceNumber(fields.cacheRead) ?? input,
      cacheWrite: priceNumber(fields.cacheWrite) ?? input,
    })
  }
  return Object.fromEntries(overrides)
}
