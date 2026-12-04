import { beforeEach, describe, expect, it, vi } from "vitest"

const create = vi.hoisted(() => vi.fn())
vi.mock("openai", () => ({
  default: class OpenAI {
    responses = { create }
  },
}))
vi.mock("./anthropic", () => ({ analyzeWithAnthropic: vi.fn() }))

import { analyzeText, analyzeTransaction } from "./analyze"
import { analyzeWithAnthropic } from "./anthropic"

const llmConfig = { provider: "openai" as const, apiKey: "key", model: "gpt-4o-mini" }
const image = { filename: "receipt.webp", contentType: "image/webp", base64: "AAAA" }
const sdkUsage = {
  input_tokens: 6000,
  output_tokens: 400,
  input_tokens_details: { cached_tokens: 1024 },
  output_tokens_details: { reasoning_tokens: 0 },
  total_tokens: 6400,
}
const usage = { inputTokens: 4976, outputTokens: 400, cacheReadTokens: 1024, cacheWriteTokens: 0 }

function response(overrides: Record<string, unknown>) {
  return {
    model: "gpt-4o-mini-2024-07-18",
    status: "completed",
    incomplete_details: null,
    output: [{ type: "message", content: [{ type: "output_text", text: '{"total":12.5}' }] }],
    output_text: '{"total":12.5}',
    usage: sdkUsage,
    ...overrides,
  }
}

describe("OpenAI structured call", () => {
  beforeEach(() => {
    create.mockReset()
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  it("returns the output with the usage breakdown and its total", async () => {
    create.mockResolvedValue(response({}))
    expect(await analyzeTransaction("prompt", {}, [image], llmConfig)).toEqual({
      success: true,
      data: { output: { total: 12.5 }, tokensUsed: 6400, usage, model: "gpt-4o-mini-2024-07-18" },
    })
  })

  it("tolerates a response without usage", async () => {
    create.mockResolvedValue(response({ usage: undefined }))
    const result = await analyzeText("prompt", {}, llmConfig)
    expect(result.success).toBe(true)
    expect(result.data?.tokensUsed).toBe(0)
  })

  it("a refusal carries usage", async () => {
    create.mockResolvedValue(
      response({ output: [{ type: "message", content: [{ type: "refusal", refusal: "no" }] }], output_text: "" })
    )
    expect(await analyzeTransaction("prompt", {}, [image], llmConfig)).toEqual({
      success: false,
      error: "The model declined to analyze this document",
      data: { output: {}, tokensUsed: 6400, usage, model: "gpt-4o-mini-2024-07-18" },
    })
  })

  it("a max_output_tokens stop carries usage", async () => {
    create.mockResolvedValue(
      response({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" }, output_text: '{"to' })
    )
    expect(await analyzeText("prompt", {}, llmConfig)).toEqual({
      success: false,
      error: "The model response was truncated",
      data: { output: {}, tokensUsed: 6400, usage, model: "gpt-4o-mini-2024-07-18" },
    })
  })

  it("no text output carries usage", async () => {
    create.mockResolvedValue(response({ output: [], output_text: "" }))
    const result = await analyzeText("prompt", {}, llmConfig)
    expect(result.success).toBe(false)
    expect(result.error).toBe("The model returned no text output")
    expect(result.data?.usage).toEqual(usage)
  })

  it("malformed JSON carries usage", async () => {
    create.mockResolvedValue(response({ output_text: "not json" }))
    const result = await analyzeText("prompt", {}, llmConfig)
    expect(result.success).toBe(false)
    expect(result.error).toBe("The model returned malformed JSON")
    expect(result.data?.tokensUsed).toBe(6400)
  })

  it("a request that never reached the model has no usage", async () => {
    create.mockRejectedValue(new Error("network down"))
    expect(await analyzeText("prompt", {}, llmConfig)).toEqual({ success: false, error: "network down" })
  })
})

describe("Anthropic routing", () => {
  const anthropicConfig = { provider: "anthropic" as const, apiKey: "key", model: "claude-opus-5-5" }

  beforeEach(() => {
    vi.mocked(analyzeWithAnthropic).mockReset()
    vi.mocked(analyzeWithAnthropic).mockResolvedValue({ success: false, error: "stub" })
  })

  it("passes the cache option through for Analyze", async () => {
    await analyzeTransaction("prompt", {}, [image], anthropicConfig, { cache: true })
    expect(analyzeWithAnthropic).toHaveBeenCalledWith("prompt", {}, [image], "key", "claude-opus-5-5", { cache: true })
  })

  it("other calls go uncached", async () => {
    await analyzeTransaction("prompt", {}, [image], anthropicConfig)
    await analyzeText("prompt", {}, anthropicConfig)
    for (const call of vi.mocked(analyzeWithAnthropic).mock.calls) expect(call[5]).toEqual({})
  })
})
