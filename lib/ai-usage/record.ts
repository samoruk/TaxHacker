import type { LLMProvider } from "@/ai/llm-defaults"
import { costMicroUsd, PriceOverrides, priceFor } from "@/ai/pricing"
import type { AiUsageBreakdown } from "@/ai/usage"
import { ActionState } from "@/lib/actions"
import { AiUsageKind, AiUsageRow } from "@/lib/ai-usage/row"

export type AiCallData = { usage: AiUsageBreakdown; model: string; tokensUsed: number }

export type AiCallResult = ActionState<AiCallData>

export type RequestedModel = { provider: LLMProvider; model: string }

// a result without data never reached the model (no key, network error), so it has nothing to record
export function usageRow(
  userId: string,
  kind: AiUsageKind,
  requested: RequestedModel,
  result: AiCallResult,
  overrides: PriceOverrides = {}
): AiUsageRow | null {
  if (!result.data) return null
  const { usage } = result.data
  const model = result.data.model?.trim() || requested.model
  return {
    userId,
    kind,
    provider: requested.provider,
    model,
    // a failed call carries data for its usage, so only success counts
    ok: result.success === true,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheReadTokens: usage.cacheReadTokens,
    cacheWriteTokens: usage.cacheWriteTokens,
    costMicroUsd: costMicroUsd(usage, priceFor(model, overrides)),
  }
}
