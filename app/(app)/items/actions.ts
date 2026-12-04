"use server"

import { ActionState } from "@/lib/actions"
import { getCurrentUser } from "@/lib/auth"
import { addDismissed, MERGE_DISMISSED_SETTING } from "@/lib/items/similar"
import { getSettings, updateSettings } from "@/models/settings"
import { renameProduct, RenameProductResult } from "@/models/transaction-items"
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
