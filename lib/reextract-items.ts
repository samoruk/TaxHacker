import { analyzeTransaction } from "@/ai/analyze"
import { AnalyzeAttachment, loadAttachmentsForAI } from "@/ai/attachments"
import { getLLMConfig } from "@/ai/llm-config"
import { llmProviderName } from "@/ai/llm-defaults"
import { buildItemsOnlyPrompt } from "@/ai/prompt"
import { itemsOnlySchema } from "@/ai/schema"
import { ActionState } from "@/lib/actions"
import { recordAiCall } from "@/lib/analyze-file"
import config from "@/lib/config"
import { recentProductNames } from "@/lib/items/aggregate"
import { majorToCents, reconcileItems, ReconcileResult } from "@/lib/items/reconcile"
import { SanitizedItem, sanitizeItems } from "@/lib/items/sanitize"
import { getFields } from "@/models/fields"
import { getFilesByTransactionId } from "@/models/files"
import { getSettings } from "@/models/settings"
import { getProductItemRows } from "@/models/transaction-items"
import { getTransactionById } from "@/models/transactions"
import { User } from "@prisma/client"

// items stay in major units, as the model returned them, so Accept goes through the item form schema once
export type ReextractedItems = { items: SanitizedItem[]; reconcile: ReconcileResult; tokensUsed: number }

// not a "use server" module on purpose: it trusts its user argument, like analyzeUnsortedFile
export async function reextractTransactionItems(
  user: User,
  transactionId: string
): Promise<ActionState<ReextractedItems>> {
  const transaction = await getTransactionById(transactionId, user.id)
  if (!transaction || transaction.userId !== user.id) {
    return { success: false, error: "Transaction not found" }
  }

  const files = await getFilesByTransactionId(transactionId, user.id)
  if (!files || files.length === 0) {
    return { success: false, error: "This transaction has no attached file to read the items from" }
  }

  const [settings, fields, productRows] = await Promise.all([
    getSettings(user.id),
    getFields(user.id),
    getProductItemRows(user.id),
  ])
  const itemsPrompt = fields.find((field) => field.code === "items")?.llm_prompt
  if (!itemsPrompt) {
    return { success: false, error: "The items field has no AI prompt" }
  }

  const llmConfig = getLLMConfig(settings)
  if (!llmConfig.apiKey) {
    return { success: false, error: `${llmProviderName(llmConfig.provider)} API key is not set` }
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

  const prompt = buildItemsOnlyPrompt(
    itemsPrompt,
    transaction.total,
    transaction.currencyCode,
    recentProductNames(productRows)
  )
  const results = await analyzeTransaction(prompt, itemsOnlySchema(itemsPrompt), attachments, llmConfig)
  await recordAiCall(user.id, "reextract", llmConfig, results)
  if (!results.success || !results.data) {
    return { success: false, error: results.error }
  }

  const items = sanitizeItems(results.data.output.items)
  const reconcile = reconcileItems(
    transaction.total,
    items.map((item) => majorToCents(item.total))
  )
  return { success: true, data: { items, reconcile, tokensUsed: results.data.tokensUsed } }
}
