import { LLMProvider } from "@/ai/llm-defaults"

export const AI_USAGE_KINDS = ["analyze", "reextract", "group", "compare"] as const

export type AiUsageKind = (typeof AI_USAGE_KINDS)[number]

export type AiUsageRow = {
  userId: string
  kind: AiUsageKind
  provider: LLMProvider
  model: string
  ok: boolean
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  costMicroUsd: number | null
}

// postgres INTEGER, so an absurd value is capped instead of failing the insert
export const MAX_DB_INT = 2_147_483_647

export function tokenCount(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return 0
  return Math.min(Math.round(value), MAX_DB_INT)
}

export function costValue(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null
  return Math.min(Math.round(value), MAX_DB_INT)
}

export function normalizeUsageRow(row: AiUsageRow): AiUsageRow {
  return {
    userId: row.userId,
    kind: row.kind,
    provider: row.provider,
    model: row.model.trim(),
    ok: row.ok,
    inputTokens: tokenCount(row.inputTokens),
    outputTokens: tokenCount(row.outputTokens),
    cacheReadTokens: tokenCount(row.cacheReadTokens),
    cacheWriteTokens: tokenCount(row.cacheWriteTokens),
    costMicroUsd: costValue(row.costMicroUsd),
  }
}
