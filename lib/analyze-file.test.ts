import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  updateUser: vi.fn(),
  getSettings: vi.fn(),
  createAiUsage: vi.fn(),
  getFileById: vi.fn(),
  saveFileAnalysis: vi.fn(),
  getLLMConfig: vi.fn(),
  loadAttachmentsForAI: vi.fn(),
  analyzeTransaction: vi.fn(),
}))

vi.mock("@/models/users", () => ({ updateUser: mocks.updateUser }))
vi.mock("@/models/settings", () => ({ getSettings: mocks.getSettings }))
vi.mock("@/models/ai-usage", () => ({ createAiUsage: mocks.createAiUsage }))
vi.mock("@/models/categories", () => ({ getCategories: async () => [] }))
vi.mock("@/models/fields", () => ({ getFields: async () => [] }))
vi.mock("@/models/files", () => ({ getFileById: mocks.getFileById, saveFileAnalysis: mocks.saveFileAnalysis }))
vi.mock("@/models/projects", () => ({ getProjects: async () => [] }))
vi.mock("@/models/transaction-items", () => ({ getProductItemRows: async () => [] }))
vi.mock("@/ai/llm-config", () => ({ getLLMConfig: mocks.getLLMConfig }))
vi.mock("@/ai/attachments", () => ({ loadAttachmentsForAI: mocks.loadAttachmentsForAI }))
vi.mock("@/ai/analyze", () => ({ analyzeTransaction: mocks.analyzeTransaction }))
vi.mock("@/lib/config", () => ({ default: { selfHosted: { isEnabled: true } } }))

import { analyzeUnsortedFile, recordAiCall } from "@/lib/analyze-file"
import type { User } from "@prisma/client"

const requested = { provider: "anthropic" as const, model: "claude-opus-5-5" }
const usage = { inputTokens: 1000, outputTokens: 100, cacheReadTokens: 0, cacheWriteTokens: 0 }
const success = { success: true, data: { usage, model: "claude-opus-5-5", tokensUsed: 1100 } }

describe("recordAiCall", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.getSettings.mockResolvedValue({})
  })

  it("debits the tokens and writes one priced row", async () => {
    await recordAiCall("user-1", "analyze", requested, success)
    expect(mocks.updateUser).toHaveBeenCalledWith("user-1", { tokenBalance: { decrement: 1100 } })
    expect(mocks.createAiUsage).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "user-1", kind: "analyze", ok: true, costMicroUsd: 6000 })
    )
  })

  it("returns the row it wrote", async () => {
    const row = await recordAiCall("user-1", "analyze", requested, success)
    expect(row).toEqual(mocks.createAiUsage.mock.calls[0][0])
  })

  it("skips the debit when asked and still writes the row", async () => {
    await recordAiCall("user-1", "compare", requested, success, { debit: false })
    expect(mocks.updateUser).not.toHaveBeenCalled()
    expect(mocks.createAiUsage).toHaveBeenCalledWith(expect.objectContaining({ kind: "compare", ok: true }))
  })

  it("prices with the ai_model_prices override", async () => {
    mocks.getSettings.mockResolvedValue({
      ai_model_prices: JSON.stringify({ "claude-opus-5-5": { input: 1, output: 1 } }),
    })
    await recordAiCall("user-1", "analyze", requested, success)
    expect(mocks.createAiUsage).toHaveBeenCalledWith(expect.objectContaining({ costMicroUsd: 1100 }))
  })

  it("a call that never reached the model debits nothing and writes no row", async () => {
    await recordAiCall("user-1", "reextract", requested, { success: false, error: "API key is invalid" })
    expect(mocks.updateUser).not.toHaveBeenCalled()
    expect(mocks.createAiUsage).not.toHaveBeenCalled()
  })

  it("never throws: a failed debit still writes the row, a failed write is only logged", async () => {
    mocks.updateUser.mockRejectedValue(new Error("db down"))
    mocks.createAiUsage.mockRejectedValue(new Error("db down"))
    await expect(recordAiCall("user-1", "group", requested, success)).resolves.toMatchObject({ costMicroUsd: 6000 })
    expect(mocks.createAiUsage).toHaveBeenCalledTimes(1)
    expect(console.error).toHaveBeenCalledTimes(2)
  })

  it("never throws when the settings cannot be read", async () => {
    mocks.getSettings.mockRejectedValue(new Error("db down"))
    await expect(recordAiCall("user-1", "analyze", requested, success)).resolves.toBeNull()
    expect(mocks.updateUser).toHaveBeenCalledTimes(1)
    expect(mocks.createAiUsage).not.toHaveBeenCalled()
  })
})

describe("analyzeUnsortedFile records its call", () => {
  const user = { id: "user-1", tokenBalance: 0 } as User
  const llmConfig = { provider: "anthropic", apiKey: "sk-ant", model: "claude-opus-5-5" }

  beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(console, "log").mockImplementation(() => {})
    vi.spyOn(console, "error").mockImplementation(() => {})
    mocks.getSettings.mockResolvedValue({})
    mocks.getLLMConfig.mockReturnValue(llmConfig)
    mocks.getFileById.mockResolvedValue({ id: "file-1", userId: "user-1", isReviewed: false, createdAt: new Date() })
    mocks.loadAttachmentsForAI.mockResolvedValue([{ filename: "receipt.webp" }])
    mocks.saveFileAnalysis.mockResolvedValue(1)
  })

  it("writes one analyze row after a stored result, with the cached request", async () => {
    mocks.analyzeTransaction.mockResolvedValue({ ...success, data: { ...success.data, output: { merchant: "X" } } })
    const result = await analyzeUnsortedFile(user, "file-1")
    expect(result.success).toBe(true)
    expect(mocks.analyzeTransaction.mock.calls[0][4]).toEqual({ cache: true })
    expect(mocks.createAiUsage).toHaveBeenCalledTimes(1)
    expect(mocks.createAiUsage).toHaveBeenCalledWith(expect.objectContaining({ kind: "analyze", ok: true }))
  })

  it("writes a not-ok row for a failed call that carries usage and stores nothing", async () => {
    mocks.analyzeTransaction.mockResolvedValue({
      success: false,
      error: "cut off",
      data: { output: {}, usage, tokensUsed: 1100, model: "claude-opus-5-5" },
    })
    const result = await analyzeUnsortedFile(user, "file-1")
    expect(result).toEqual({ success: false, error: "cut off" })
    expect(mocks.saveFileAnalysis).not.toHaveBeenCalled()
    expect(mocks.createAiUsage).toHaveBeenCalledWith(expect.objectContaining({ kind: "analyze", ok: false }))
  })
})
