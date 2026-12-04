import { describe, expect, it } from "vitest"
import { COMPARE_MODELS, compareModelOptions, compareModelProvider, DEFAULT_OPENAI_MODEL } from "./llm-defaults"

describe("compareModelProvider", () => {
  it("finds the provider of a listed model", () => {
    expect(compareModelProvider("claude-haiku-5-5")).toBe("anthropic")
    expect(compareModelProvider(DEFAULT_OPENAI_MODEL)).toBe("openai")
  })

  it("rejects unlisted models and non-strings", () => {
    expect(compareModelProvider("claude-opus-4-1")).toBeNull()
    expect(compareModelProvider("")).toBeNull()
    expect(compareModelProvider(undefined)).toBeNull()
    expect(compareModelProvider({ model: "claude-opus-5-5" })).toBeNull()
  })
})

describe("compareModelOptions", () => {
  it("offers only providers with a key", () => {
    expect(compareModelOptions(["anthropic"]).map((option) => option.model)).toEqual([...COMPARE_MODELS.anthropic])
    expect(compareModelOptions(["openai"])).toEqual([{ provider: "openai", model: DEFAULT_OPENAI_MODEL }])
    expect(compareModelOptions([])).toEqual([])
  })

  it("keeps the provider order when both have a key", () => {
    const providers = compareModelOptions(["anthropic", "openai"]).map((option) => option.provider)
    expect(providers[0]).toBe("openai")
    expect(providers.at(-1)).toBe("anthropic")
  })
})
