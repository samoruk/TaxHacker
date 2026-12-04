import { ActionState } from "@/lib/actions"
import { tokenCount } from "@/lib/ai-usage/row"
import type { AnalysisResult } from "./analyze"

export type AiUsageBreakdown = {
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

type Count = number | null | undefined

export type AnthropicUsageLike = {
  input_tokens?: Count
  output_tokens?: Count
  cache_read_input_tokens?: Count
  cache_creation_input_tokens?: Count
}

export type OpenAIUsageLike = {
  input_tokens?: Count
  output_tokens?: Count
  input_tokens_details?: { cached_tokens?: Count } | null
}

export function emptyUsage(): AiUsageBreakdown {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
}

// anthropic reports cache tokens apart from input_tokens
export function anthropicUsage(usage: AnthropicUsageLike | null | undefined): AiUsageBreakdown {
  if (!usage) return emptyUsage()
  return {
    inputTokens: tokenCount(usage.input_tokens),
    outputTokens: tokenCount(usage.output_tokens),
    cacheReadTokens: tokenCount(usage.cache_read_input_tokens),
    cacheWriteTokens: tokenCount(usage.cache_creation_input_tokens),
  }
}

// openai counts cached tokens inside input_tokens and has no separate cache write
export function openaiUsage(usage: OpenAIUsageLike | null | undefined): AiUsageBreakdown {
  if (!usage) return emptyUsage()
  const input = tokenCount(usage.input_tokens)
  const cached = Math.min(tokenCount(usage.input_tokens_details?.cached_tokens), input)
  return {
    inputTokens: input - cached,
    outputTokens: tokenCount(usage.output_tokens),
    cacheReadTokens: cached,
    cacheWriteTokens: 0,
  }
}

export function totalTokens(usage: AiUsageBreakdown): number {
  return usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens + usage.outputTokens
}

export type CallFailure = "refusal" | "truncated" | "no-text" | "bad-json"

export function callFailureMessage(failure: CallFailure, textOnly: boolean): string {
  switch (failure) {
    case "refusal":
      return textOnly ? "The model declined to answer" : "The model declined to analyze this document"
    case "truncated":
      return textOnly
        ? "The model response was truncated"
        : "The model response was truncated, try a document with fewer pages"
    case "no-text":
      return "The model returned no text output"
    case "bad-json":
      return "The model returned malformed JSON"
  }
}

// a failed call that reached the model still carries its usage, so it can be recorded and debited
export function failedWithUsage(error: string, usage: AiUsageBreakdown, model: string): ActionState<AnalysisResult> {
  return { success: false, error, data: { output: {}, tokensUsed: totalTokens(usage), usage, model } }
}
