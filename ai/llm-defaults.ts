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
