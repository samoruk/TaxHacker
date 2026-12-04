import { describe, expect, it } from "vitest"
import { buildAnthropicMessages } from "./anthropic-request"

const page1 = { filename: "receipt.pdf", contentType: "image/webp", base64: "PAGE1" }
const page2 = { filename: "receipt.pdf", contentType: "image/png", base64: "PAGE2" }

function image(base64: string, mediaType: string) {
  return { type: "image", source: { type: "base64", media_type: mediaType, data: base64 } }
}

describe("buildAnthropicMessages", () => {
  it("cached: the prompt is a system block with cache_control and the user message holds only the images", () => {
    expect(buildAnthropicMessages("prompt", [page1], { cache: true })).toEqual({
      system: [{ type: "text", text: "prompt", cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: [image("PAGE1", "image/webp")] }],
    })
  })

  it("cached: several pages keep their order", () => {
    const { messages } = buildAnthropicMessages("prompt", [page1, page2], { cache: true })
    expect(messages[0].content).toEqual([image("PAGE1", "image/webp"), image("PAGE2", "image/png")])
  })

  it("uncached: images first, prompt last, in one user message and without cache_control", () => {
    const parts = buildAnthropicMessages("prompt", [page1, page2])
    expect(parts).toEqual({
      messages: [
        {
          role: "user",
          content: [image("PAGE1", "image/webp"), image("PAGE2", "image/png"), { type: "text", text: "prompt" }],
        },
      ],
    })
    expect(JSON.stringify(parts)).not.toContain("cache_control")
  })

  it("cache: false is the uncached shape", () => {
    expect(buildAnthropicMessages("prompt", [page1], { cache: false })).toEqual(
      buildAnthropicMessages("prompt", [page1])
    )
  })

  it("text-only calls keep the prompt as the user message, even when caching is asked for", () => {
    const expected = { messages: [{ role: "user", content: [{ type: "text", text: "prompt" }] }] }
    expect(buildAnthropicMessages("prompt", [])).toEqual(expected)
    expect(buildAnthropicMessages("prompt", [], { cache: true })).toEqual(expected)
  })
})
