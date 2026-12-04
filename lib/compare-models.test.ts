import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  getTransactionById: vi.fn(),
  getFilesByTransactionId: vi.fn(),
  getSettings: vi.fn(),
  providerApiKey: vi.fn(),
  loadAttachmentsForAI: vi.fn(),
  analyzeTransaction: vi.fn(),
  buildAnalyzePrompt: vi.fn(),
  recordAiCall: vi.fn(),
}))

// the mocked modules expose only readers, so a write through them would throw
vi.mock("@/models/transactions", () => ({ getTransactionById: mocks.getTransactionById }))
vi.mock("@/models/files", () => ({ getFilesByTransactionId: mocks.getFilesByTransactionId }))
vi.mock("@/models/settings", () => ({ getSettings: mocks.getSettings }))
vi.mock("@/ai/llm-config", () => ({ providerApiKey: mocks.providerApiKey }))
vi.mock("@/ai/attachments", () => ({ loadAttachmentsForAI: mocks.loadAttachmentsForAI }))
vi.mock("@/ai/analyze", () => ({ analyzeTransaction: mocks.analyzeTransaction }))
vi.mock("@/lib/analyze-file", () => ({
  buildAnalyzePrompt: mocks.buildAnalyzePrompt,
  recordAiCall: mocks.recordAiCall,
}))
vi.mock("@/lib/config", () => ({ default: { selfHosted: { isEnabled: true } } }))

import { compareTransactionModel } from "@/lib/compare-models"
import type { User } from "@prisma/client"

const user = { id: "user-1", tokenBalance: 0 } as User
const usage = { inputTokens: 3000, outputTokens: 400, cacheReadTokens: 0, cacheWriteTokens: 0 }
const output = {
  merchant: "Countdown",
  issuedAt: "2026-11-30",
  total: 12.5,
  currencyCode: "NZD",
  items: [{ name: "Bread", total: 12.5 }],
}
const transaction = {
  id: "tx-1",
  userId: "user-1",
  merchant: "Countdown",
  issuedAt: new Date("2026-11-30T00:00:00.000Z"),
  total: 1250,
  currencyCode: "NZD",
  items: [{ total: 1250 }],
  extra: null,
}

describe("compareTransactionModel", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    mocks.getTransactionById.mockResolvedValue(transaction)
    mocks.getFilesByTransactionId.mockResolvedValue([{ id: "file-1" }, { id: "file-2" }])
    mocks.getSettings.mockResolvedValue({ llm_provider: "openai" })
    mocks.providerApiKey.mockReturnValue("sk-ant")
    mocks.loadAttachmentsForAI.mockImplementation(async (_user, file) => [{ filename: file.id }])
    mocks.buildAnalyzePrompt.mockResolvedValue({ prompt: "PROMPT", schema: { type: "object" } })
    mocks.analyzeTransaction.mockResolvedValue({
      success: true,
      data: { output, usage, tokensUsed: 3400, model: "claude-haiku-5-5" },
    })
    mocks.recordAiCall.mockResolvedValue({ costMicroUsd: 500 })
  })

  it("reads every file with the Analyze prompt, uncached, on the chosen model", async () => {
    const result = await compareTransactionModel(user, "tx-1", "claude-haiku-5-5")
    expect(result.success).toBe(true)
    expect(mocks.providerApiKey).toHaveBeenCalledWith({ llm_provider: "openai" }, "anthropic")
    expect(mocks.analyzeTransaction).toHaveBeenCalledTimes(1)
    const args = mocks.analyzeTransaction.mock.calls[0]
    expect(args).toEqual([
      "PROMPT",
      { type: "object" },
      [{ filename: "file-1" }, { filename: "file-2" }],
      { provider: "anthropic", apiKey: "sk-ant", model: "claude-haiku-5-5" },
    ])
  })

  it("records a compare row without debiting and returns the cost and summary", async () => {
    const result = await compareTransactionModel(user, "tx-1", "claude-haiku-5-5")
    expect(mocks.recordAiCall).toHaveBeenCalledWith(
      "user-1",
      "compare",
      expect.objectContaining({ provider: "anthropic", model: "claude-haiku-5-5" }),
      expect.objectContaining({ success: true }),
      { debit: false }
    )
    expect(result.data).toMatchObject({ costMicroUsd: 500, tokensUsed: 3400, model: "claude-haiku-5-5", usage })
    expect(result.data?.summary.differing).toEqual([])
  })

  it("records a failed call that carries usage and returns its error", async () => {
    const failed = { success: false, error: "cut off", data: { output: {}, usage, tokensUsed: 3400, model: "x" } }
    mocks.analyzeTransaction.mockResolvedValue(failed)
    const result = await compareTransactionModel(user, "tx-1", "claude-haiku-5-5")
    expect(result).toEqual({ success: false, error: "cut off" })
    expect(mocks.recordAiCall).toHaveBeenCalledWith("user-1", "compare", expect.anything(), failed, { debit: false })
  })

  it("refuses a model that is not offered before touching anything", async () => {
    const result = await compareTransactionModel(user, "tx-1", "claude-opus-4-1")
    expect(result.success).toBe(false)
    expect(mocks.getTransactionById).not.toHaveBeenCalled()
    expect(mocks.analyzeTransaction).not.toHaveBeenCalled()
  })

  it("needs a key for the provider that serves the model", async () => {
    mocks.providerApiKey.mockReturnValue("")
    const result = await compareTransactionModel(user, "tx-1", "gpt-4o-mini")
    expect(result).toEqual({ success: false, error: "OpenAI API key is not set" })
    expect(mocks.providerApiKey).toHaveBeenCalledWith(expect.anything(), "openai")
    expect(mocks.analyzeTransaction).not.toHaveBeenCalled()
    expect(mocks.recordAiCall).not.toHaveBeenCalled()
  })

  it("stops when the transaction is missing or has no files", async () => {
    mocks.getTransactionById.mockResolvedValueOnce(null)
    expect((await compareTransactionModel(user, "tx-1", "claude-haiku-5-5")).error).toBe("Transaction not found")
    mocks.getFilesByTransactionId.mockResolvedValueOnce([])
    expect((await compareTransactionModel(user, "tx-1", "claude-haiku-5-5")).success).toBe(false)
    expect(mocks.analyzeTransaction).not.toHaveBeenCalled()
  })
})
