import { describe, expect, it } from "vitest"
import { MODEL_PRICES, parsePriceOverrides } from "@/ai/pricing"
import { priceFieldName, priceFormModels, priceOverridesFromForm } from "@/lib/ai-usage/price-form"

describe("priceFormModels", () => {
  it("lists seen models first with date suffixes stripped, then overrides, then the built-in list, once each", () => {
    const models = priceFormModels(["gpt-4o-mini-2024-07-18", "claude-opus-5-5-20261101"], {
      "my-model": { input: 1, output: 2, cacheRead: 1, cacheWrite: 1 },
    })
    expect(models.slice(0, 3)).toEqual(["gpt-4o-mini", "claude-opus-5-5", "my-model"])
    expect(models).toHaveLength(3 + Object.keys(MODEL_PRICES).length - 1)
    expect(new Set(models).size).toBe(models.length)
  })
})

describe("priceOverridesFromForm", () => {
  it("keeps models with prices and skips blank ones", () => {
    const result = priceOverridesFromForm([
      [priceFieldName("gpt-4o-mini", "input"), "0.15"],
      [priceFieldName("gpt-4o-mini", "output"), " 0.6 "],
      [priceFieldName("gpt-4o-mini", "cacheRead"), ""],
      [priceFieldName("claude-opus-5-5", "input"), ""],
      [priceFieldName("claude-opus-5-5", "output"), "  "],
      ["$ACTION_ID_abc", "x"],
    ])
    expect(result).toEqual({ success: true, data: { "gpt-4o-mini": { input: 0.15, output: 0.6 } } })
  })

  it("round-trips through parsePriceOverrides with cache prices defaulting to input", () => {
    const result = priceOverridesFromForm([
      [priceFieldName("gpt-4o-mini", "input"), "0.15"],
      [priceFieldName("gpt-4o-mini", "output"), "0.6"],
      [priceFieldName("claude-opus-5-5", "input"), "4"],
      [priceFieldName("claude-opus-5-5", "output"), "20"],
      [priceFieldName("claude-opus-5-5", "cacheRead"), "0.2"],
      [priceFieldName("claude-opus-5-5", "cacheWrite"), "5"],
    ])
    if (!result.success) throw new Error(result.error)
    expect(parsePriceOverrides(JSON.stringify(result.data))).toEqual({
      "gpt-4o-mini": { input: 0.15, output: 0.6, cacheRead: 0.15, cacheWrite: 0.15 },
      "claude-opus-5-5": { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
    })
  })

  it("rejects a price that is not a non-negative number", () => {
    const result = priceOverridesFromForm([
      [priceFieldName("gpt-4o-mini", "input"), "abc"],
      [priceFieldName("gpt-4o-mini", "output"), "1"],
    ])
    expect(result).toEqual({ success: false, error: 'gpt-4o-mini: "abc" is not a price in US$ per million tokens' })
    expect(
      priceOverridesFromForm([
        [priceFieldName("gpt-4o-mini", "input"), "-1"],
        [priceFieldName("gpt-4o-mini", "output"), "1"],
      ]).success
    ).toBe(false)
  })

  it("rejects an override without both input and output", () => {
    const result = priceOverridesFromForm([[priceFieldName("gpt-4o-mini", "cacheRead"), "0.1"]])
    expect(result).toEqual({
      success: false,
      error: "gpt-4o-mini: an override needs both the input and the output price",
    })
  })
})
