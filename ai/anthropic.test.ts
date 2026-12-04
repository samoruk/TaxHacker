import { beforeEach, describe, expect, it, vi } from "vitest"

const create = vi.hoisted(() => vi.fn())
vi.mock("@anthropic-ai/sdk", () => {
  class APIError extends Error {
    status?: number
  }
  class AuthenticationError extends APIError {}
  class RateLimitError extends APIError {}
  class Anthropic {
    static APIError = APIError
    static AuthenticationError = AuthenticationError
    static RateLimitError = RateLimitError
    beta = { messages: { create } }
  }
  return { default: Anthropic }
})

import { analyzeWithAnthropic } from "./anthropic"

const image = { filename: "receipt.webp", contentType: "image/webp", base64: "AAAA" }
const sdkUsage = {
  input_tokens: 5900,
  output_tokens: 16000,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: null,
}
const usage = { inputTokens: 5900, outputTokens: 16000, cacheReadTokens: 0, cacheWriteTokens: 0 }

function response(overrides: Record<string, unknown>) {
  return {
    model: "claude-opus-5-5",
    stop_reason: "end_turn",
    content: [{ type: "text", text: '{"total":12.5}' }],
    usage: sdkUsage,
    ...overrides,
  }
}

describe("analyzeWithAnthropic", () => {
  beforeEach(() => {
    create.mockReset()
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  it("returns the output with the usage breakdown and its total", async () => {
    create.mockResolvedValue(
      response({
        usage: {
          input_tokens: 100,
          output_tokens: 700,
          cache_read_input_tokens: 5000,
          cache_creation_input_tokens: 50,
        },
      })
    )
    expect(await analyzeWithAnthropic("prompt", {}, [image], "key", "claude-opus-5-5")).toEqual({
      success: true,
      data: {
        output: { total: 12.5 },
        tokensUsed: 5850,
        usage: { inputTokens: 100, outputTokens: 700, cacheReadTokens: 5000, cacheWriteTokens: 50 },
        model: "claude-opus-5-5",
      },
    })
  })

  it("a refusal carries the usage of the model that answered", async () => {
    create.mockResolvedValue(response({ stop_reason: "refusal", model: "claude-sonnet-5", content: [] }))
    expect(await analyzeWithAnthropic("prompt", {}, [image], "key", "claude-opus-5-5")).toEqual({
      success: false,
      error: "The model declined to analyze this document",
      data: { output: {}, tokensUsed: 21900, usage, model: "claude-sonnet-5" },
    })
  })

  it("a max_tokens stop carries usage", async () => {
    create.mockResolvedValue(response({ stop_reason: "max_tokens" }))
    expect(await analyzeWithAnthropic("prompt", {}, [image], "key", "claude-opus-5-5")).toEqual({
      success: false,
      error: "The model response was truncated, try a document with fewer pages",
      data: { output: {}, tokensUsed: 21900, usage, model: "claude-opus-5-5" },
    })
  })

  it("no text output carries usage", async () => {
    create.mockResolvedValue(response({ content: [] }))
    const result = await analyzeWithAnthropic("prompt", {}, [], "key", "claude-opus-5-5")
    expect(result.success).toBe(false)
    expect(result.error).toBe("The model returned no text output")
    expect(result.data?.usage).toEqual(usage)
  })

  it("malformed JSON carries usage", async () => {
    create.mockResolvedValue(response({ content: [{ type: "text", text: '{"total":' }] }))
    const result = await analyzeWithAnthropic("prompt", {}, [], "key", "claude-opus-5-5")
    expect(result).toEqual({
      success: false,
      error: "The model returned malformed JSON",
      data: { output: {}, tokensUsed: 21900, usage, model: "claude-opus-5-5" },
    })
  })

  it("a cached call sends the prompt as a cached system block and keeps the schema and fallback options", async () => {
    create.mockResolvedValue(response({}))
    await analyzeWithAnthropic("prompt", { type: "object" }, [image], "key", "claude-opus-5-5", { cache: true })
    expect(create).toHaveBeenCalledWith({
      model: "claude-opus-5-5",
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: { type: "json_schema", schema: { type: "object" } } },
      system: [{ type: "text", text: "prompt", cache_control: { type: "ephemeral" } }],
      messages: [
        {
          role: "user",
          content: [{ type: "image", source: { type: "base64", media_type: "image/webp", data: "AAAA" } }],
        },
      ],
    })
  })

  it("an uncached call keeps today's request shape", async () => {
    create.mockResolvedValue(response({}))
    await analyzeWithAnthropic("prompt", { type: "object" }, [image], "key", "claude-haiku-5-5")
    const request = create.mock.calls[0][0]
    expect(request).toEqual({
      model: "claude-haiku-5-5",
      max_tokens: 16000,
      output_config: { effort: "medium", format: { type: "json_schema", schema: { type: "object" } } },
      messages: [
        {
          role: "user",
          content: [
            { type: "image", source: { type: "base64", media_type: "image/webp", data: "AAAA" } },
            { type: "text", text: "prompt" },
          ],
        },
      ],
    })
    expect(JSON.stringify(request)).not.toContain("cache_control")
  })

  it("a request that never reached the model has no usage", async () => {
    create.mockRejectedValue(new Error("socket hang up"))
    expect(await analyzeWithAnthropic("prompt", {}, [image], "key", "claude-opus-5-5")).toEqual({
      success: false,
      error: "socket hang up",
    })
  })
})
