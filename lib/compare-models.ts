import { AnalysisOutput, analyzeTransaction } from "@/ai/analyze"
import { AnalyzeAttachment, loadAttachmentsForAI } from "@/ai/attachments"
import { providerApiKey } from "@/ai/llm-config"
import { compareModelProvider, llmProviderName } from "@/ai/llm-defaults"
import type { AiUsageBreakdown } from "@/ai/usage"
import { ActionState } from "@/lib/actions"
import { compareSummary, CompareSummary, savedItemTotals } from "@/lib/ai-usage/compare"
import { buildAnalyzePrompt, recordAiCall } from "@/lib/analyze-file"
import config from "@/lib/config"
import { getFilesByTransactionId } from "@/models/files"
import { getSettings } from "@/models/settings"
import { getTransactionById } from "@/models/transactions"
import { User } from "@prisma/client"

export type ComparedModel = {
  output: AnalysisOutput
  usage: AiUsageBreakdown
  tokensUsed: number
  costMicroUsd: number | null
  model: string
  summary: CompareSummary
}

// not a "use server" module on purpose: it trusts its user argument, like analyzeUnsortedFile
// writes only the usage row: no file, transaction or item changes, no token debit, and no prompt caching
export async function compareTransactionModel(
  user: User,
  transactionId: string,
  model: string
): Promise<ActionState<ComparedModel>> {
  const provider = compareModelProvider(model)
  if (!provider) return { success: false, error: "This model is not offered for comparison" }

  const transaction = await getTransactionById(transactionId, user.id)
  if (!transaction || transaction.userId !== user.id) {
    return { success: false, error: "Transaction not found" }
  }

  const files = await getFilesByTransactionId(transactionId, user.id)
  if (!files || files.length === 0) {
    return { success: false, error: "This transaction has no attached file to read" }
  }

  const settings = await getSettings(user.id)
  const apiKey = providerApiKey(settings, provider)
  if (!apiKey) {
    return { success: false, error: `${llmProviderName(provider)} API key is not set` }
  }

  if (!config.selfHosted.isEnabled && (user.tokenBalance ?? 0) < 0) {
    return { success: false, error: "You used all your AI tokens, please upgrade your account" }
  }

  const attachments: AnalyzeAttachment[] = []
  try {
    for (const file of files) attachments.push(...(await loadAttachmentsForAI(user, file)))
  } catch (error) {
    console.error("Failed to retrieve files:", error)
    return { success: false, error: "Failed to retrieve files: " + error }
  }

  const { prompt, schema } = await buildAnalyzePrompt(user.id, settings)
  const llmConfig = { provider, apiKey, model }
  const results = await analyzeTransaction(prompt, schema, attachments, llmConfig)
  const row = await recordAiCall(user.id, "compare", llmConfig, results, { debit: false })
  if (!results.success || !results.data) {
    return { success: false, error: results.error }
  }

  const summary = compareSummary(
    {
      merchant: transaction.merchant,
      issuedAt: transaction.issuedAt,
      total: transaction.total,
      currencyCode: transaction.currencyCode,
      itemTotals: savedItemTotals(transaction.items ?? [], transaction.extra),
    },
    results.data.output
  )
  return {
    success: true,
    data: {
      output: results.data.output,
      usage: results.data.usage,
      tokensUsed: results.data.tokensUsed,
      costMicroUsd: row?.costMicroUsd ?? null,
      model: results.data.model,
      summary,
    },
  }
}
