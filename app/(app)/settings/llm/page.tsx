import { getLLMConfig } from "@/ai/llm-config"
import { AI_MODEL_PRICES_SETTING, MODEL_PRICES, parsePriceOverrides } from "@/ai/pricing"
import { AiPricesForm } from "@/components/settings/ai-prices-form"
import { AiUsageCard } from "@/components/settings/ai-usage-card"
import LLMSettingsForm, { ApiKeyStatus } from "@/components/settings/llm-settings-form"
import { priceFormModels } from "@/lib/ai-usage/price-form"
import { costPerAnalysis, recentMonths, rowsInRange, usageByKind, usageByMonth } from "@/lib/ai-usage/summary"
import { getCurrentUser } from "@/lib/auth"
import config from "@/lib/config"
import { getAiUsage } from "@/models/ai-usage"
import { getFields } from "@/models/fields"
import { getSettings, withoutApiKeys } from "@/models/settings"

function apiKeyStatus(storedKey: string | undefined, envKey: string | undefined): ApiKeyStatus {
  if (storedKey) return "saved"
  return envKey ? "env" : "none"
}

const USAGE_MONTHS = 6
// a few days more than the months shown, so the oldest month starts complete whatever the time zone
const USAGE_WINDOW_MS = (USAGE_MONTHS * 31 + 2) * 24 * 60 * 60 * 1000

export default async function LlmSettingsPage() {
  const user = await getCurrentUser()
  const settings = await getSettings(user.id)
  const fields = await getFields(user.id)
  const now = new Date()
  const usage = await getAiUsage(user.id, new Date(now.getTime() - USAGE_WINDOW_MS))
  const months = recentMonths(now, USAGE_MONTHS)
  const inShownMonths = rowsInRange(usage, { from: months[months.length - 1], to: months[0] })
  const overrides = parsePriceOverrides(settings[AI_MODEL_PRICES_SETTING])
  const priceRows = priceFormModels(
    inShownMonths.map((row) => row.model),
    overrides
  ).map((model) => ({
    model,
    builtIn: Object.hasOwn(MODEL_PRICES, model) ? MODEL_PRICES[model] : null,
    override: Object.hasOwn(overrides, model) ? overrides[model] : null,
  }))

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

      <div className="mt-10 flex w-full max-w-2xl flex-col gap-6">
        <AiUsageCard
          months={usageByMonth(inShownMonths, months)}
          kinds={usageByKind(inShownMonths, months[0])}
          perModel={costPerAnalysis(inShownMonths)}
        />
        <AiPricesForm rows={priceRows} />
      </div>
    </>
  )
}
