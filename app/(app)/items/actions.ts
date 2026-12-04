"use server"

import { groupProducts } from "@/ai/group-products"
import { getLLMConfig } from "@/ai/llm-config"
import { llmProviderName } from "@/ai/llm-defaults"
import { ActionState } from "@/lib/actions"
import { recordAiCall } from "@/lib/analyze-file"
import { getCurrentUser } from "@/lib/auth"
import config from "@/lib/config"
import { aggregateProducts } from "@/lib/items/aggregate"
import { aiGroupsToPairs, AISuggestions, groupingNames, MERGE_AI_SUGGESTIONS_SETTING } from "@/lib/items/ai-groups"
import { addDismissed, MERGE_DISMISSED_SETTING, parseDismissed, suggestMerges } from "@/lib/items/similar"
import { getSettings, updateSettings } from "@/models/settings"
import { getProductItemRows, renameProduct, RenameProductResult } from "@/models/transaction-items"
import { revalidatePath } from "next/cache"

export async function renameProductAction(
  _prevState: ActionState<RenameProductResult> | null,
  formData: FormData
): Promise<ActionState<RenameProductResult>> {
  try {
    const user = await getCurrentUser()
    const productKey = formData.get("productKey")
    const productName = formData.get("productName")
    if (typeof productKey !== "string" || !productKey || typeof productName !== "string") {
      return { success: false, error: "Product and new name are required" }
    }

    const result = await renameProduct(user.id, productKey, productName)
    if (!result.success) return { success: false, error: result.error }

    revalidatePath("/items", "layout")
    return { success: true, data: result.data }
  } catch (error) {
    console.error("Failed to rename product:", error)
    return { success: false, error: "Failed to rename product" }
  }
}

export async function mergeProductsAction(fromKey: string, intoKey: string): Promise<ActionState<RenameProductResult>> {
  try {
    const user = await getCurrentUser()
    if (typeof fromKey !== "string" || typeof intoKey !== "string" || !fromKey || !intoKey || fromKey === intoKey) {
      return { success: false, error: "Pick two different products" }
    }

    const result = await renameProduct(user.id, fromKey, intoKey, { requireExisting: true })
    if (!result.success) return { success: false, error: result.error }

    revalidatePath("/items", "layout")
    return { success: true, data: result.data }
  } catch (error) {
    console.error("Failed to merge products:", error)
    return { success: false, error: "Failed to merge products" }
  }
}

export async function dismissMergeAction(a: string, b: string): Promise<ActionState<null>> {
  try {
    const user = await getCurrentUser()
    if (typeof a !== "string" || typeof b !== "string" || !a || !b || a === b) {
      return { success: false, error: "Pick two different products" }
    }

    const settings = await getSettings(user.id)
    await updateSettings(user.id, MERGE_DISMISSED_SETTING, addDismissed(settings[MERGE_DISMISSED_SETTING], a, b))

    revalidatePath("/items")
    return { success: true, data: null }
  } catch (error) {
    console.error("Failed to dismiss merge suggestion:", error)
    return { success: false, error: "Failed to dismiss the suggestion" }
  }
}

export async function findDuplicatesWithAIAction(): Promise<ActionState<{ pairs: number; tokensUsed: number }>> {
  try {
    const user = await getCurrentUser()
    const [settings, rows] = await Promise.all([getSettings(user.id), getProductItemRows(user.id)])

    const llmConfig = getLLMConfig(settings)
    if (!llmConfig.apiKey) {
      return { success: false, error: `${llmProviderName(llmConfig.provider)} API key is not set` }
    }
    if (!config.selfHosted.isEnabled && (user.tokenBalance ?? 0) < 0) {
      return { success: false, error: "You used all your AI tokens, please upgrade your account" }
    }

    const products = aggregateProducts(rows)
    if (products.length < 2) return { success: false, error: "There are not enough products to compare" }

    const result = await groupProducts(groupingNames(products), llmConfig)
    await recordAiCall(user.id, "group", llmConfig, result)
    if (!result.success || !result.data) return { success: false, error: result.error ?? "AI grouping failed" }

    const dismissed = parseDismissed(settings[MERGE_DISMISSED_SETTING])
    const pairs = aiGroupsToPairs(result.data.groups, products, dismissed, suggestMerges(products, dismissed))
    const stored: AISuggestions = { createdAt: new Date().toISOString(), tokensUsed: result.data.tokensUsed, pairs }
    await updateSettings(user.id, MERGE_AI_SUGGESTIONS_SETTING, JSON.stringify(stored))

    revalidatePath("/items")
    return { success: true, data: { pairs: pairs.length, tokensUsed: result.data.tokensUsed } }
  } catch (error) {
    console.error("Failed to find duplicates with AI:", error)
    return { success: false, error: "Failed to find duplicates with AI" }
  }
}
