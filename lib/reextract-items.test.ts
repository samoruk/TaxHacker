import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  getTransactionById: vi.fn(),
  getFilesByTransactionId: vi.fn(),
  getSettings: vi.fn(),
  getLLMConfig: vi.fn(),
  loadAttachmentsForAI: vi.fn(),
  analyzeTransaction: vi.fn(),
  recordAiCall: vi.fn(),
}))

vi.mock("@/models/transactions", () => ({ getTransactionById: mocks.getTransactionById }))
vi.mock("@/models/files", () => ({ getFilesByTransactionId: mocks.getFilesByTransactionId }))
vi.mock("@/models/settings", () => ({ getSettings: mocks.getSettings }))
vi.mock("@/models/fields", () => ({ getFields: async () => [{ code: "items", llm_prompt: "line items" }] }))
vi.mock("@/models/transaction-items", () => ({ getProductItemRows: async () => [] }))
vi.mock("@/ai/llm-config", () => ({ getLLMConfig: mocks.getLLMConfig }))
vi.mock("@/ai/attachments", () => ({ loadAttachmentsForAI: mocks.loadAttachmentsForAI }))
vi.mock("@/ai/analyze", () => ({ analyzeTransaction: mocks.analyzeTransaction }))
vi.mock("@/lib/analyze-file", () => ({ recordAiCall: mocks.recordAiCall }))
vi.mock("@/lib/config", () => ({ default: { selfHosted: { isEnabled: true } } }))

import { reextractTransactionItems } from "@/lib/reextract-items"
import type { User } from "@prisma/client"

const user = { id: "user-1", tokenBalance: 0 } as User
const llmConfig = { provider: "anthropic", apiKey: "sk-ant", model: "claude-opus-5-5" }
const usage = { inputTokens: 3000, outputTokens: 400, cacheReadTokens: 0, cacheWriteTokens: 0 }

describe("reextractTransactionItems records its call", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.getTransactionById.mockResolvedValue({ id: "tx-1", userId: "user-1", total: 1250, currencyCode: "NZD" })
    mocks.getFilesByTransactionId.mockResolvedValue([{ id: "file-1" }])
    mocks.getSettings.mockResolvedValue({})
    mocks.getLLMConfig.mockReturnValue(llmConfig)
    mocks.loadAttachmentsForAI.mockResolvedValue([{ filename: "receipt.webp" }])
  })

  it("records a reextract row for an uncached call that succeeded", async () => {
    const results = {
      success: true,
      data: { output: { items: [{ name: "Bread", total: 12.5 }] }, usage, tokensUsed: 3400, model: "claude-opus-5-5" },
    }
    mocks.analyzeTransaction.mockResolvedValue(results)
    const result = await reextractTransactionItems(user, "tx-1")
    expect(result.success).toBe(true)
    expect(mocks.analyzeTransaction.mock.calls[0]).toHaveLength(4)
    expect(mocks.recordAiCall).toHaveBeenCalledExactlyOnceWith("user-1", "reextract", llmConfig, results)
  })

  it("records a failed call that carries usage and returns its error", async () => {
    const failed = { success: false, error: "cut off", data: { output: {}, usage, tokensUsed: 3400, model: "x" } }
    mocks.analyzeTransaction.mockResolvedValue(failed)
    const result = await reextractTransactionItems(user, "tx-1")
    expect(result).toEqual({ success: false, error: "cut off" })
    expect(mocks.recordAiCall).toHaveBeenCalledExactlyOnceWith("user-1", "reextract", llmConfig, failed)
  })

  it("records nothing when the call is never made", async () => {
    mocks.getLLMConfig.mockReturnValue({ ...llmConfig, apiKey: "" })
    const result = await reextractTransactionItems(user, "tx-1")
    expect(result.success).toBe(false)
    expect(mocks.analyzeTransaction).not.toHaveBeenCalled()
    expect(mocks.recordAiCall).not.toHaveBeenCalled()
  })
})
