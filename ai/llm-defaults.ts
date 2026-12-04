export const LLM_PROVIDER_CODES = ["openai", "anthropic"] as const

export type LLMProvider = (typeof LLM_PROVIDER_CODES)[number]

export const LLM_PROVIDERS: { code: LLMProvider; name: string }[] = [
  { code: "openai", name: "OpenAI" },
  { code: "anthropic", name: "Anthropic" },
]

export function llmProviderName(code: LLMProvider): string {
  return LLM_PROVIDERS.find((provider) => provider.code === code)?.name ?? code
}

export const DEFAULT_LLM_PROVIDER: LLMProvider = "openai"
export const DEFAULT_OPENAI_MODEL = "gpt-4o-mini"
export const DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-5"

// anthropic ids from the claude-api skill (current Opus, Sonnet, Haiku), 2026-12-05; openai keeps only its default
export const COMPARE_MODELS: Record<LLMProvider, readonly string[]> = {
  anthropic: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
  openai: [DEFAULT_OPENAI_MODEL],
}

export type CompareModelOption = { provider: LLMProvider; model: string }

export function compareModelProvider(model: unknown): LLMProvider | null {
  if (typeof model !== "string") return null
  return LLM_PROVIDER_CODES.find((provider) => COMPARE_MODELS[provider].includes(model)) ?? null
}

export function compareModelOptions(providersWithKey: LLMProvider[]): CompareModelOption[] {
  return LLM_PROVIDER_CODES.filter((provider) => providersWithKey.includes(provider)).flatMap((provider) =>
    COMPARE_MODELS[provider].map((model) => ({ provider, model }))
  )
}
