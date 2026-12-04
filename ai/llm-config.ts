import "server-only"

import config from "@/lib/config"
import { SettingsMap } from "@/models/settings"
import { DEFAULT_ANTHROPIC_MODEL, DEFAULT_OPENAI_MODEL, LLM_PROVIDER_CODES, LLMProvider } from "./llm-defaults"

export type LLMConfig = {
  provider: LLMProvider
  apiKey: string
  model: string
}

export function providerApiKey(settings: SettingsMap, provider: LLMProvider): string {
  if (provider === "anthropic") return settings.anthropic_api_key || config.ai.anthropicApiKey || ""
  return settings.openai_api_key || config.ai.openaiApiKey || ""
}

export function providersWithApiKey(settings: SettingsMap): LLMProvider[] {
  return LLM_PROVIDER_CODES.filter((provider) => providerApiKey(settings, provider))
}

// reads env keys through lib/config, so client components must import llm-defaults instead
export function getLLMConfig(settings: SettingsMap): LLMConfig {
  if (settings.llm_provider === "anthropic") {
    return {
      provider: "anthropic",
      apiKey: providerApiKey(settings, "anthropic"),
      model: settings.anthropic_model?.trim() || DEFAULT_ANTHROPIC_MODEL,
    }
  }

  return {
    provider: "openai",
    apiKey: providerApiKey(settings, "openai"),
    model: DEFAULT_OPENAI_MODEL,
  }
}
