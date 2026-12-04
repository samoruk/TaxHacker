import { describe, expect, it } from "vitest"
import { AiCallResult, usageRow } from "@/lib/ai-usage/record"

const requested = { provider: "anthropic" as const, model: "claude-opus-5-5" }
const usage = { inputTokens: 5900, outputTokens: 800, cacheReadTokens: 1000, cacheWriteTokens: 200 }

// opus 5.5: 5900×4 + 800×20 + 1000×0.2 + 200×5 = 40800 micro-dollars
const OPUS_COST = 40800

describe("usageRow", () => {
  it("builds an ok row with the breakdown and the cost from the price list", () => {
    const result: AiCallResult = {
      success: true,
      data: { usage, model: "claude-opus-5-5-20261101", tokensUsed: 7900 },
    }
    expect(usageRow("user-1", "analyze", requested, result)).toEqual({
      userId: "user-1",
      kind: "analyze",
      provider: "anthropic",
      model: "claude-opus-5-5-20261101",
      ok: true,
      inputTokens: 5900,
      outputTokens: 800,
      cacheReadTokens: 1000,
      cacheWriteTokens: 200,
      costMicroUsd: OPUS_COST,
    })
  })

  it("a failure that reached the model is recorded, not ok, with its cost", () => {
    const result: AiCallResult = {
      success: false,
      error: "The model response was truncated",
      data: { usage, model: "claude-opus-5-5", tokensUsed: 7900 },
    }
    const row = usageRow("user-1", "reextract", requested, result)
    expect(row).toMatchObject({ kind: "reextract", ok: false, inputTokens: 5900, costMicroUsd: OPUS_COST })
  })

  it("a failure without usage writes no row", () => {
    expect(usageRow("user-1", "analyze", requested, { success: false, error: "API key is invalid" })).toBeNull()
    expect(usageRow("user-1", "analyze", requested, { success: false, error: "x", data: null })).toBeNull()
  })

  it("an unknown model keeps its tokens with a null cost", () => {
    const result: AiCallResult = { success: true, data: { usage, model: "gpt-4o-mini", tokensUsed: 7900 } }
    const row = usageRow("user-1", "group", { provider: "openai", model: "gpt-4o-mini" }, result)
    expect(row).toMatchObject({ provider: "openai", model: "gpt-4o-mini", inputTokens: 5900, costMicroUsd: null })
  })

  it("a price override prices a model the list does not know", () => {
    const result: AiCallResult = { success: true, data: { usage, model: "gpt-4o-mini", tokensUsed: 7900 } }
    const overrides = { "gpt-4o-mini": { input: 1, output: 2, cacheRead: 0.5, cacheWrite: 1 } }
    const row = usageRow("user-1", "group", { provider: "openai", model: "gpt-4o-mini" }, result, overrides)
    expect(row?.costMicroUsd).toBe(5900 + 1600 + 500 + 200)
  })

  it("falls back to the requested model when the result names none", () => {
    const result: AiCallResult = { success: true, data: { usage, model: "  ", tokensUsed: 7900 } }
    expect(usageRow("user-1", "compare", requested, result)).toMatchObject({
      model: "claude-opus-5-5",
      costMicroUsd: OPUS_COST,
    })
  })

  it("prices the answering model, not the requested one, after a fallback", () => {
    const result: AiCallResult = { success: true, data: { usage, model: "claude-haiku-4-5", tokensUsed: 7900 } }
    // haiku 4.5: 5900×1 + 800×5 + 1000×0.1 + 200×1.25
    expect(usageRow("user-1", "analyze", requested, result)).toMatchObject({
      model: "claude-haiku-4-5",
      costMicroUsd: 10250,
    })
  })
})
