import { beforeEach, describe, expect, it, vi } from "vitest"

const analyzeText = vi.hoisted(() => vi.fn())
vi.mock("./analyze", () => ({ analyzeText }))

import { buildGroupingPrompt, groupProducts, productGroupsSchema } from "./group-products"

const llmConfig = { provider: "anthropic" as const, apiKey: "test-key", model: "test-model" }
const usage = { inputTokens: 300, outputTokens: 21, cacheReadTokens: 0, cacheWriteTokens: 0 }

describe("buildGroupingPrompt", () => {
  it("lists every name on its own line after the instructions", () => {
    const prompt = buildGroupingPrompt(["Anchor Blue Milk", "Anchr Blue Milk"])
    expect(prompt).toContain("same product written differently")
    expect(prompt).toContain("Copy every name exactly as listed")
    expect(prompt.endsWith("\n\nAnchor Blue Milk\nAnchr Blue Milk")).toBe(true)
  })
})

describe("productGroupsSchema", () => {
  it("is strict-mode shaped: every property required, no extra properties", () => {
    const group = productGroupsSchema.properties.groups.items
    expect(productGroupsSchema.required).toEqual(["groups"])
    expect(productGroupsSchema.additionalProperties).toBe(false)
    expect(group.required).toEqual(Object.keys(group.properties))
    expect(group.additionalProperties).toBe(false)
  })
})

describe("groupProducts", () => {
  beforeEach(() => analyzeText.mockReset())

  it("sends the prompt and schema through analyzeText and parses the groups", async () => {
    analyzeText.mockResolvedValue({
      success: true,
      data: {
        output: { groups: [{ canonical: "A", members: ["A", "B", 3] }, "junk"] },
        tokensUsed: 321,
        usage,
        model: "test-model",
      },
    })
    const result = await groupProducts(["A", "B"], llmConfig)
    expect(analyzeText).toHaveBeenCalledWith(buildGroupingPrompt(["A", "B"]), productGroupsSchema, llmConfig)
    expect(result).toEqual({
      success: true,
      data: { groups: [{ canonical: "A", members: ["A", "B"] }], tokensUsed: 321, usage, model: "test-model" },
    })
  })

  it("a failure that reached the model carries its usage and model", async () => {
    analyzeText.mockResolvedValue({
      success: false,
      error: "The model response was truncated",
      data: { output: {}, tokensUsed: 321, usage, model: "answering-model" },
    })
    expect(await groupProducts(["A", "B"], llmConfig)).toEqual({
      success: false,
      error: "The model response was truncated",
      data: { groups: [], tokensUsed: 321, usage, model: "answering-model" },
    })
  })

  it("a failed result never yields groups, even when its output has some", async () => {
    analyzeText.mockResolvedValue({
      success: false,
      error: "The model response was truncated",
      data: { output: { groups: [{ canonical: "A", members: ["A", "B"] }] }, tokensUsed: 321, usage, model: "m" },
    })
    const result = await groupProducts(["A", "B"], llmConfig)
    expect(result.success).toBe(false)
    expect(result.data?.groups).toEqual([])
  })

  it("passes a provider error through", async () => {
    analyzeText.mockResolvedValue({ success: false, error: "Anthropic API key is invalid" })
    expect(await groupProducts(["A", "B"], llmConfig)).toEqual({
      success: false,
      error: "Anthropic API key is invalid",
    })
  })
})
