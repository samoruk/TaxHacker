import { describe, expect, it } from "vitest"
import { anthropicUsage, callFailureMessage, emptyUsage, failedWithUsage, openaiUsage, totalTokens } from "./usage"

describe("anthropicUsage", () => {
  it("maps every field of a full usage object", () => {
    expect(
      anthropicUsage({
        input_tokens: 120,
        output_tokens: 800,
        cache_read_input_tokens: 5000,
        cache_creation_input_tokens: 300,
      })
    ).toEqual({ inputTokens: 120, outputTokens: 800, cacheReadTokens: 5000, cacheWriteTokens: 300 })
  })

  it("treats missing or null cache fields as zero", () => {
    expect(anthropicUsage({ input_tokens: 5900, output_tokens: 700 })).toEqual({
      inputTokens: 5900,
      outputTokens: 700,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    })
    expect(
      anthropicUsage({
        input_tokens: 10,
        output_tokens: 2,
        cache_read_input_tokens: null,
        cache_creation_input_tokens: null,
      })
    ).toEqual({ inputTokens: 10, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0 })
  })

  it("returns zeros for null or undefined usage", () => {
    expect(anthropicUsage(null)).toEqual(emptyUsage())
    expect(anthropicUsage(undefined)).toEqual(emptyUsage())
  })

  it("drops negative and NaN counts", () => {
    expect(anthropicUsage({ input_tokens: -5, output_tokens: Number.NaN })).toEqual(emptyUsage())
  })
})

describe("openaiUsage", () => {
  it("splits cached tokens out of input_tokens", () => {
    expect(
      openaiUsage({ input_tokens: 6000, output_tokens: 400, input_tokens_details: { cached_tokens: 4096 } })
    ).toEqual({ inputTokens: 1904, outputTokens: 400, cacheReadTokens: 4096, cacheWriteTokens: 0 })
  })

  it("counts everything as uncached input without input_tokens_details", () => {
    expect(openaiUsage({ input_tokens: 6000, output_tokens: 400 })).toEqual({
      inputTokens: 6000,
      outputTokens: 400,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    })
    expect(openaiUsage({ input_tokens: 6000, output_tokens: 400, input_tokens_details: null })).toEqual({
      inputTokens: 6000,
      outputTokens: 400,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    })
  })

  it("never reports more cached tokens than input tokens", () => {
    expect(openaiUsage({ input_tokens: 100, output_tokens: 1, input_tokens_details: { cached_tokens: 500 } })).toEqual({
      inputTokens: 0,
      outputTokens: 1,
      cacheReadTokens: 100,
      cacheWriteTokens: 0,
    })
  })

  it("returns zeros for null or undefined usage", () => {
    expect(openaiUsage(null)).toEqual(emptyUsage())
    expect(openaiUsage(undefined)).toEqual(emptyUsage())
  })
})

describe("totalTokens", () => {
  it("adds input, cache read, cache write and output", () => {
    expect(totalTokens({ inputTokens: 120, outputTokens: 800, cacheReadTokens: 5000, cacheWriteTokens: 300 })).toBe(
      6220
    )
  })

  it("is zero for empty usage", () => {
    expect(totalTokens(emptyUsage())).toBe(0)
  })

  it("keeps the old openai total once cached tokens are split out", () => {
    const usage = openaiUsage({ input_tokens: 6000, output_tokens: 400, input_tokens_details: { cached_tokens: 4096 } })
    expect(totalTokens(usage)).toBe(6400)
  })
})

describe("failedWithUsage", () => {
  it("returns a failure that still carries usage, tokens and model", () => {
    const usage = { inputTokens: 6000, outputTokens: 16000, cacheReadTokens: 0, cacheWriteTokens: 0 }
    expect(failedWithUsage(callFailureMessage("truncated", false), usage, "claude-opus-5-5")).toEqual({
      success: false,
      error: "The model response was truncated, try a document with fewer pages",
      data: { output: {}, tokensUsed: 22000, usage, model: "claude-opus-5-5" },
    })
  })
})

describe("callFailureMessage", () => {
  it("words document and text-only failures differently", () => {
    expect(callFailureMessage("refusal", false)).toBe("The model declined to analyze this document")
    expect(callFailureMessage("refusal", true)).toBe("The model declined to answer")
    expect(callFailureMessage("truncated", true)).toBe("The model response was truncated")
    expect(callFailureMessage("no-text", true)).toBe("The model returned no text output")
    expect(callFailureMessage("bad-json", false)).toBe("The model returned malformed JSON")
  })
})
