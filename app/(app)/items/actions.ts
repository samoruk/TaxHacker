"use server"

import { ActionState } from "@/lib/actions"
import { getCurrentUser } from "@/lib/auth"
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
