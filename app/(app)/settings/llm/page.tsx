import { getLLMConfig } from "@/ai/llm-config"
import LLMSettingsForm, { ApiKeyStatus } from "@/components/settings/llm-settings-form"
import { getCurrentUser } from "@/lib/auth"
import config from "@/lib/config"
import { getFields } from "@/models/fields"
import { getSettings, withoutApiKeys } from "@/models/settings"

function apiKeyStatus(storedKey: string | undefined, envKey: string | undefined): ApiKeyStatus {
  if (storedKey) return "saved"
  return envKey ? "env" : "none"
}

export default async function LlmSettingsPage() {
  const user = await getCurrentUser()
  const settings = await getSettings(user.id)
  const fields = await getFields(user.id)

  return (
    <>
      <div className="w-full max-w-2xl">
        <LLMSettingsForm
          settings={withoutApiKeys(settings)}
          apiKeys={{
            openai: apiKeyStatus(settings.openai_api_key, config.ai.openaiApiKey),
            anthropic: apiKeyStatus(settings.anthropic_api_key, config.ai.anthropicApiKey),
          }}
          fields={fields}
          provider={getLLMConfig(settings).provider}
          showApiKey={config.selfHosted.isEnabled}
        />
      </div>
    </>
  )
}
