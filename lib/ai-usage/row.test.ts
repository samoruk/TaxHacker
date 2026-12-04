import { describe, expect, it } from "vitest"
import { AiUsageRow, costValue, MAX_DB_INT, normalizeUsageRow, tokenCount } from "@/lib/ai-usage/row"

const row: AiUsageRow = {
  userId: "user-1",
  kind: "analyze",
  provider: "anthropic",
  model: "claude-opus-5-5",
  ok: true,
  inputTokens: 5900,
  outputTokens: 800,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costMicroUsd: 12345,
}

describe("tokenCount", () => {
  it("keeps whole positive counts", () => {
    expect(tokenCount(5900)).toBe(5900)
    expect(tokenCount(0)).toBe(0)
  })

  it("clamps negative, NaN, infinite and non-numbers to 0", () => {
    expect(tokenCount(-5)).toBe(0)
    expect(tokenCount(Number.NaN)).toBe(0)
    expect(tokenCount(Number.POSITIVE_INFINITY)).toBe(0)
    expect(tokenCount(undefined)).toBe(0)
    expect(tokenCount(null)).toBe(0)
    expect(tokenCount("12")).toBe(0)
  })

  it("rounds fractions and caps at the database int range", () => {
    expect(tokenCount(10.6)).toBe(11)
    expect(tokenCount(MAX_DB_INT + 10)).toBe(MAX_DB_INT)
  })
})

describe("costValue", () => {
  it("keeps zero and positive costs, rounded", () => {
    expect(costValue(0)).toBe(0)
    expect(costValue(12.5)).toBe(13)
  })

  it("turns an unknown or broken cost into null", () => {
    expect(costValue(null)).toBeNull()
    expect(costValue(-1)).toBeNull()
    expect(costValue(Number.NaN)).toBeNull()
    expect(costValue(Number.POSITIVE_INFINITY)).toBeNull()
  })

  it("caps at the database int range", () => {
    expect(costValue(MAX_DB_INT * 2)).toBe(MAX_DB_INT)
  })
})

describe("normalizeUsageRow", () => {
  it("leaves a valid row unchanged", () => {
    expect(normalizeUsageRow(row)).toEqual(row)
  })

  it("clamps every token count and the cost, and trims the model", () => {
    expect(
      normalizeUsageRow({
        ...row,
        model: "  claude-opus-5-5 ",
        inputTokens: -3,
        outputTokens: Number.NaN,
        cacheReadTokens: 1.4,
        cacheWriteTokens: Number.NEGATIVE_INFINITY,
        costMicroUsd: Number.NaN,
      })
    ).toEqual({
      ...row,
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 1,
      cacheWriteTokens: 0,
      costMicroUsd: null,
    })
  })

  it("keeps a failed call with no price", () => {
    expect(normalizeUsageRow({ ...row, ok: false, costMicroUsd: null })).toEqual({
      ...row,
      ok: false,
      costMicroUsd: null,
    })
  })
})
