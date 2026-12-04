import { LLM_PROVIDER_CODES, LLMProvider } from "@/ai/llm-defaults"
import { AI_USAGE_KINDS, AiUsageKind, MAX_DB_INT } from "@/lib/ai-usage/row"

export type StoredAiUsage = {
  id: string
  createdAt: Date | string
  kind: string
  provider: string
  model: string
  ok: boolean
  inputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
  costMicroUsd: number | null
}

export type RestoredAiUsage = {
  createdAt: Date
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

export function aiUsageToBackupRow(row: StoredAiUsage): StoredAiUsage {
  return {
    id: row.id,
    createdAt: row.createdAt,
    kind: row.kind,
    provider: row.provider,
    model: row.model,
    ok: row.ok,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    cacheReadTokens: row.cacheReadTokens,
    cacheWriteTokens: row.cacheWriteTokens,
    costMicroUsd: row.costMicroUsd,
  }
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_DB_INT ? value : null
}

function isKind(value: unknown): value is AiUsageKind {
  return AI_USAGE_KINDS.some((kind) => kind === value)
}

function isProvider(value: unknown): value is LLMProvider {
  return LLM_PROVIDER_CODES.some((provider) => provider === value)
}

// the row has been through preprocessRowData; null marks a malformed row, which the restore counts as failed
export function aiUsageFromBackupRow(row: Record<string, unknown>): RestoredAiUsage | null {
  const { createdAt, kind, provider, model, ok } = row
  // a call without its date would land in the month of the restore and skew that month's cost
  if (!(createdAt instanceof Date)) return null
  if (!isKind(kind) || !isProvider(provider)) return null
  if (typeof model !== "string" || model.trim() === "" || typeof ok !== "boolean") return null

  const inputTokens = count(row.inputTokens)
  const outputTokens = count(row.outputTokens)
  const cacheReadTokens = count(row.cacheReadTokens)
  const cacheWriteTokens = count(row.cacheWriteTokens)
  if (inputTokens === null || outputTokens === null || cacheReadTokens === null || cacheWriteTokens === null) {
    return null
  }

  const noCost = row.costMicroUsd === null || row.costMicroUsd === undefined
  const costMicroUsd = noCost ? null : count(row.costMicroUsd)
  if (!noCost && costMicroUsd === null) return null

  return {
    createdAt,
    kind,
    provider,
    model: model.trim(),
    ok,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    costMicroUsd,
  }
}
