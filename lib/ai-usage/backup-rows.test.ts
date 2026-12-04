import { describe, expect, it } from "vitest"
import { aiUsageFromBackupRow, aiUsageToBackupRow, StoredAiUsage } from "@/lib/ai-usage/backup-rows"
import { ARCHIVED_FIELD_TYPES, preprocessRowData } from "@/lib/backups/rows"

const STORED: StoredAiUsage = {
  id: "0b6f1c2e-3d4a-4b5c-8d9e-0f1a2b3c4d5e",
  createdAt: new Date("2026-11-30T23:30:00.000Z"),
  kind: "analyze",
  provider: "anthropic",
  model: "claude-opus-5-5",
  ok: true,
  inputTokens: 512,
  outputTokens: 800,
  cacheReadTokens: 5400,
  cacheWriteTokens: 0,
  costMicroUsd: 31_250,
}

// export, JSON in the archive, then the restore's typed preprocessing
function restored(row: Record<string, unknown>) {
  const archived = JSON.parse(JSON.stringify(row))
  return aiUsageFromBackupRow(preprocessRowData(archived, ARCHIVED_FIELD_TYPES.ai_usage))
}

describe("ai_usage backup rows", () => {
  it("round-trips a row with its date, counts and cost", () => {
    expect(restored(aiUsageToBackupRow(STORED))).toEqual({
      createdAt: new Date("2026-11-30T23:30:00.000Z"),
      kind: "analyze",
      provider: "anthropic",
      model: "claude-opus-5-5",
      ok: true,
      inputTokens: 512,
      outputTokens: 800,
      cacheReadTokens: 5400,
      cacheWriteTokens: 0,
      costMicroUsd: 31_250,
    })
  })

  it("keeps a failed call and a call without a price", () => {
    const row = restored({
      ...STORED,
      kind: "compare",
      provider: "openai",
      model: "gpt-4o-mini",
      ok: false,
      costMicroUsd: null,
    })
    expect(row).toMatchObject({ kind: "compare", provider: "openai", ok: false, costMicroUsd: null })
  })

  it("restores numbers archived as strings", () => {
    expect(restored({ ...STORED, inputTokens: "512", costMicroUsd: "31250" })).toMatchObject({
      inputTokens: 512,
      costMicroUsd: 31_250,
    })
  })

  it("rejects a row without a usable date", () => {
    expect(restored({ ...STORED, createdAt: null })).toBeNull()
    expect(restored({ ...STORED, createdAt: "yesterday" })).toBeNull()
  })

  it("rejects an unknown kind or provider, a blank model and a non-boolean ok", () => {
    expect(restored({ ...STORED, kind: "chat" })).toBeNull()
    expect(restored({ ...STORED, provider: "mistral" })).toBeNull()
    expect(restored({ ...STORED, model: " " })).toBeNull()
    expect(restored({ ...STORED, ok: "true" })).toBeNull()
  })

  it("rejects missing, negative or non-numeric token counts and a negative cost", () => {
    expect(restored({ ...STORED, outputTokens: undefined })).toBeNull()
    expect(restored({ ...STORED, cacheReadTokens: -1 })).toBeNull()
    expect(restored({ ...STORED, inputTokens: "lots" })).toBeNull()
    expect(restored({ ...STORED, costMicroUsd: -5 })).toBeNull()
  })
})
