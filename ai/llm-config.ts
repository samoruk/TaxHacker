import "server-only"

import config from "@/lib/config"
import { SettingsMap } from "@/models/settings"
import { DEFAULT_ANTHROPIC_MODEL, DEFAULT_OPENAI_MODEL, LLMProvider } from "./llm-defaults"

export type LLMConfig = {
  provider: LLMProvider
  apiKey: string
  model: string
}

// reads env keys through lib/config, so client components must import llm-defaults instead
export function getLLMConfig(settings: SettingsMap): LLMConfig {
  if (settings.llm_provider === "anthropic") {
    return {
      provider: "anthropic",
      apiKey: settings.anthropic_api_key || config.ai.anthropicApiKey || "",
      model: settings.anthropic_model?.trim() || DEFAULT_ANTHROPIC_MODEL,
    }
  }

  return {
    provider: "openai",
    apiKey: settings.openai_api_key || config.ai.openaiApiKey || "",
    model: DEFAULT_OPENAI_MODEL,
  }
}
