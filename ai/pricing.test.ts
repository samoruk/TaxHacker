import { describe, expect, it } from "vitest"
import { MODEL_PRICES, costMicroUsd, parsePriceOverrides, priceFor, stripDateSuffix } from "./pricing"
import { emptyUsage } from "./usage"

const custom = { input: 1, output: 2, cacheRead: 0.5, cacheWrite: 1.5 }

describe("MODEL_PRICES", () => {
  it("covers the opus, sonnet and haiku models of the 5 family", () => {
    for (const model of [
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
      "claude-opus-5",
      "claude-sonnet-5",
    ]) {
      expect(MODEL_PRICES[model], model).toBeDefined()
    }
  })

  it("has finite, non-negative prices with the 5-minute cache write at 1.25x input", () => {
    for (const [model, price] of Object.entries(MODEL_PRICES)) {
      for (const value of Object.values(price)) {
        expect(Number.isFinite(value) && value >= 0, model).toBe(true)
      }
      expect(price.cacheWrite, model).toBeCloseTo(price.input * 1.25, 10)
      expect(price.cacheRead, model).toBeLessThan(price.input)
    }
  })

  it("prices the default analysis model", () => {
    expect(MODEL_PRICES["claude-opus-5-5"]).toEqual({ input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 })
  })
})

describe("stripDateSuffix", () => {
  it("removes an anthropic or openai date suffix and leaves other ids alone", () => {
    expect(stripDateSuffix("claude-haiku-4-5-20251001")).toBe("claude-haiku-4-5")
    expect(stripDateSuffix("gpt-4o-mini-2024-07-18")).toBe("gpt-4o-mini")
    expect(stripDateSuffix("claude-opus-5-5")).toBe("claude-opus-5-5")
    expect(stripDateSuffix("claude-opus-4-8")).toBe("claude-opus-4-8")
    expect(stripDateSuffix("model-2024")).toBe("model-2024")
  })
})

describe("priceFor", () => {
  it("matches an exact model id", () => {
    expect(priceFor("claude-sonnet-5-5")).toBe(MODEL_PRICES["claude-sonnet-5-5"])
    expect(priceFor("  claude-sonnet-5-5 ")).toBe(MODEL_PRICES["claude-sonnet-5-5"])
  })

  it("matches a dated anthropic id (-YYYYMMDD)", () => {
    expect(priceFor("claude-haiku-4-5-20251001")).toBe(MODEL_PRICES["claude-haiku-4-5"])
  })

  it("matches a dated openai id (-YYYY-MM-DD) through an override", () => {
    const overrides = { "gpt-4o-mini": custom }
    expect(priceFor("gpt-4o-mini-2024-07-18", overrides)).toBe(custom)
  })

  it("lets an override win over the built-in price", () => {
    expect(priceFor("claude-opus-5-5", { "claude-opus-5-5": custom })).toBe(custom)
  })

  it("prefers an override of the undated id over the built-in price of the exact id", () => {
    expect(priceFor("claude-haiku-4-5-20251001", { "claude-haiku-4-5": custom })).toBe(custom)
  })

  it("prefers an exact override over an undated one", () => {
    const dated = { ...custom, input: 9 }
    expect(priceFor("gpt-4o-mini-2024-07-18", { "gpt-4o-mini": custom, "gpt-4o-mini-2024-07-18": dated })).toBe(dated)
  })

  it("returns null for an unknown or empty model", () => {
    expect(priceFor("gpt-4o-mini")).toBeNull()
    expect(priceFor("gpt-4o-mini-2024-07-18")).toBeNull()
    expect(priceFor("")).toBeNull()
    expect(priceFor("   ")).toBeNull()
  })

  it("ignores inherited object keys", () => {
    expect(priceFor("constructor")).toBeNull()
    expect(priceFor("toString", {})).toBeNull()
  })
})

describe("costMicroUsd", () => {
  it("returns null without a price", () => {
    expect(costMicroUsd({ ...emptyUsage(), inputTokens: 100 }, null)).toBeNull()
  })

  it("is zero for no tokens", () => {
    expect(costMicroUsd(emptyUsage(), MODEL_PRICES["claude-opus-5-5"])).toBe(0)
  })

  it("prices a typical uncached opus analysis", () => {
    // 5900 × $4/M + 700 × $20/M = $0.0236 + $0.014
    const usage = { ...emptyUsage(), inputTokens: 5900, outputTokens: 700 }
    expect(costMicroUsd(usage, MODEL_PRICES["claude-opus-5-5"])).toBe(37_600)
  })

  it("prices cache reads and writes at their own rates", () => {
    const price = { input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 }
    expect(costMicroUsd({ ...emptyUsage(), cacheReadTokens: 5000 }, price)).toBe(1000)
    expect(costMicroUsd({ ...emptyUsage(), cacheWriteTokens: 5000 }, price)).toBe(25_000)
    expect(
      costMicroUsd({ inputTokens: 900, outputTokens: 700, cacheReadTokens: 5000, cacheWriteTokens: 0 }, price)
    ).toBe(3600 + 14_000 + 1000)
  })

  it("rounds once on the sum, not per token type", () => {
    const price = { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 }
    // 3 × 0.1 + 2 × 0.125 = 0.55 rounds to 1; rounding each part first would give 0
    expect(costMicroUsd({ ...emptyUsage(), inputTokens: 3, cacheWriteTokens: 2 }, price)).toBe(1)
    expect(costMicroUsd({ ...emptyUsage(), inputTokens: 4 }, price)).toBe(0)
    expect(costMicroUsd({ ...emptyUsage(), outputTokens: 3 }, price)).toBe(2)
  })
})

describe("parsePriceOverrides", () => {
  it("parses a full override", () => {
    expect(parsePriceOverrides(JSON.stringify({ "gpt-4o-mini": custom }))).toEqual({ "gpt-4o-mini": custom })
  })

  it("defaults missing cache prices to the input price", () => {
    expect(parsePriceOverrides(JSON.stringify({ "gpt-4o-mini": { input: 0.15, output: 0.6 } }))).toEqual({
      "gpt-4o-mini": { input: 0.15, output: 0.6, cacheRead: 0.15, cacheWrite: 0.15 },
    })
  })

  it("trims model keys and accepts a zero price", () => {
    expect(parsePriceOverrides(JSON.stringify({ " local ": { input: 0, output: 0 } }))).toEqual({
      local: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    })
  })

  it("returns an empty object for missing or malformed json", () => {
    expect(parsePriceOverrides(null)).toEqual({})
    expect(parsePriceOverrides(undefined)).toEqual({})
    expect(parsePriceOverrides("")).toEqual({})
    expect(parsePriceOverrides("{not json")).toEqual({})
    expect(parsePriceOverrides("[1,2]")).toEqual({})
    expect(parsePriceOverrides("42")).toEqual({})
    expect(parsePriceOverrides("null")).toEqual({})
  })

  it("drops garbage entries and keeps the valid ones", () => {
    const value = JSON.stringify({
      good: custom,
      "": custom,
      "  ": custom,
      noOutput: { input: 1 },
      negative: { input: -1, output: 2 },
      text: { input: "1", output: "2" },
      list: [1, 2],
      empty: null,
      scalar: 3,
      badCache: { input: 1, output: 2, cacheRead: -5, cacheWrite: "x" },
    })
    expect(parsePriceOverrides(value)).toEqual({
      good: custom,
      badCache: { input: 1, output: 2, cacheRead: 1, cacheWrite: 1 },
    })
  })

  it("keeps a __proto__ key as plain data", () => {
    const overrides = parsePriceOverrides('{"__proto__": {"input": 1, "output": 2}}')
    expect(Object.getPrototypeOf(overrides)).toBe(Object.prototype)
    expect(priceFor("__proto__", overrides)).toEqual({ input: 1, output: 2, cacheRead: 1, cacheWrite: 1 })
  })
})
