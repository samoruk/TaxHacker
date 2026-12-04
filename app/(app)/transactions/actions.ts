"use server"

import { compareModelProvider } from "@/ai/llm-defaults"
import { transactionItemFormSchema } from "@/forms/transaction-items"
import { transactionFormSchema } from "@/forms/transactions"
import { ActionState } from "@/lib/actions"
import { getCurrentUser } from "@/lib/auth"
import {
  getDirectorySize,
  getTransactionFileUploadPath,
  getUserUploadsDirectory,
  isEnoughStorageToUploadFile,
} from "@/lib/files"
import { DUPLICATE_FOUND, splitConfirmDuplicate } from "@/lib/duplicates/confirm"
import { discardStoredFiles, storeUploadedFiles } from "@/lib/files/upload"
import { UploadResult, uploadOutcome } from "@/lib/files/upload-result"
import { sanitizeItems } from "@/lib/items/sanitize"
import { ComparedModel, compareTransactionModel } from "@/lib/compare-models"
import { ReextractedItems, reextractTransactionItems } from "@/lib/reextract-items"
import { bulkUpdateSchema } from "@/lib/transactions/bulk-patch"
import { updateField } from "@/models/fields"
import { unlinkStoredFile } from "@/models/files"
import { replaceTransactionItems } from "@/models/transaction-items"
import {
  appendTransactionFiles,
  bulkDeleteTransactions,
  bulkUpdateTransactions,
  BulkUpdateResult,
  checkDuplicateTransaction,
  createTransaction,
  deleteTransaction,
  detachTransactionFile,
  getTransactionById,
  updateTransaction,
} from "@/models/transactions"
import { updateUser } from "@/models/users"
import { Transaction, User } from "@prisma/client"
import { revalidatePath } from "next/cache"
import { z } from "zod"

// the rows are already committed, so a failure here is logged instead of reporting the delete as failed
async function unlinkDeletedFiles(user: User, files: { path: string }[]): Promise<void> {
  if (!files.length) return
  try {
    for (const file of files) await unlinkStoredFile(user, file)
    const storageUsed = await getDirectorySize(await getUserUploadsDirectory(user))
    await updateUser(user.id, { storageUsed })
  } catch (error) {
    console.error("Failed to clean up deleted transaction files:", error)
  }
}

export async function createTransactionAction(
  _prevState: ActionState<Transaction> | null,
  formData: FormData
): Promise<ActionState<Transaction>> {
  try {
    const user = await getCurrentUser()
    const { confirmed, entries } = splitConfirmDuplicate(formData)
    const validatedForm = transactionFormSchema.safeParse(entries)

    if (!validatedForm.success) {
      return { success: false, error: validatedForm.error.message }
    }

    if (!confirmed) {
      const duplicates = await checkDuplicateTransaction(user.id, validatedForm.data)
      if (duplicates) return { success: false, error: DUPLICATE_FOUND, duplicates }
    }

    const transaction = await createTransaction(user.id, validatedForm.data)

    revalidatePath("/transactions")
    return { success: true, data: transaction }
  } catch (error) {
    console.error("Failed to create transaction:", error)
    return { success: false, error: "Failed to create transaction" }
  }
}

export async function saveTransactionAction(
  _prevState: ActionState<Transaction> | null,
  formData: FormData
): Promise<ActionState<Transaction>> {
  try {
    const user = await getCurrentUser()
    const transactionId = formData.get("transactionId") as string
    const validatedForm = transactionFormSchema.safeParse(Object.fromEntries(formData.entries()))

    if (!validatedForm.success) {
      return { success: false, error: validatedForm.error.message }
    }

    const transaction = await updateTransaction(transactionId, user.id, validatedForm.data)

    revalidatePath("/transactions")
    return { success: true, data: transaction }
  } catch (error) {
    console.error("Failed to update transaction:", error)
    return { success: false, error: "Failed to save transaction" }
  }
}

// read-only: the AI result is shown beside the current items and only replaceItemsAction writes
export async function reextractItemsAction(transactionId: string): Promise<ActionState<ReextractedItems>> {
  try {
    const user = await getCurrentUser()
    return await reextractTransactionItems(user, transactionId)
  } catch (error) {
    console.error("Failed to re-extract items:", error)
    return { success: false, error: "Failed to re-extract items" }
  }
}

// read-only like re-extract: the only write is the "compare" usage row, so nothing is revalidated
export async function compareModelAction(transactionId: string, model: string): Promise<ActionState<ComparedModel>> {
  if (!compareModelProvider(model)) {
    return { success: false, error: "This model is not offered for comparison" }
  }
  try {
    const user = await getCurrentUser()
    return await compareTransactionModel(user, transactionId, model)
  } catch (error) {
    console.error("Failed to compare models:", error)
    return { success: false, error: "Failed to compare models" }
  }
}

export async function replaceItemsAction(
  transactionId: string,
  items: unknown
): Promise<ActionState<{ items: number }>> {
  try {
    const user = await getCurrentUser()
    const sanitized = sanitizeItems(items)
    // an empty extraction would silently wipe the receipt's items
    if (sanitized.length === 0) return { success: false, error: "No items to save" }

    const validated = z.array(transactionItemFormSchema).safeParse(sanitized)
    if (!validated.success) {
      return { success: false, error: validated.error.issues.map((issue) => issue.message).join("; ") }
    }

    const result = await replaceTransactionItems(user.id, transactionId, validated.data)
    if (!result.success) return { success: false, error: result.error }

    revalidatePath("/transactions")
    revalidatePath(`/transactions/${transactionId}`)
    revalidatePath("/items", "layout")
    return { success: true, data: result.data }
  } catch (error) {
    console.error("Failed to replace items:", error)
    return { success: false, error: "Failed to save the new items" }
  }
}

export async function deleteTransactionAction(
  _prevState: ActionState<Transaction> | null,
  transactionId: string
): Promise<ActionState<Transaction>> {
  try {
    const user = await getCurrentUser()
    const transaction = await getTransactionById(transactionId, user.id)
    if (!transaction) throw new Error("Transaction not found")

    const { files } = await deleteTransaction(transaction.id, user.id)
    await unlinkDeletedFiles(user, files)

    revalidatePath("/transactions")

    return { success: true, data: transaction }
  } catch (error) {
    console.error("Failed to delete transaction:", error)
    return { success: false, error: "Failed to delete transaction" }
  }
}

export async function deleteTransactionFileAction(
  transactionId: string,
  fileId: string
): Promise<ActionState<Transaction>> {
  if (!fileId || !transactionId) {
    return { success: false, error: "File ID and transaction ID are required" }
  }

  const user = await getCurrentUser()
  const result = await detachTransactionFile(transactionId, user.id, fileId)
  if (!result.detached) {
    return { success: false, error: result.error }
  }
  if (result.file) await unlinkStoredFile(user, result.file)

  // Update user storage used
  const storageUsed = await getDirectorySize(await getUserUploadsDirectory(user))
  await updateUser(user.id, { storageUsed })

  revalidatePath(`/transactions/${transactionId}`)
  return { success: true, data: result.transaction }
}

export async function uploadTransactionFilesAction(formData: FormData): Promise<ActionState<UploadResult>> {
  try {
    const transactionId = formData.get("transactionId")
    const entries = formData.getAll("files")

    if (!entries.length || typeof transactionId !== "string" || !transactionId) {
      return { success: false, error: "No files or transaction ID provided" }
    }

    const user = await getCurrentUser()
    const transaction = await getTransactionById(transactionId, user.id)
    if (!transaction) {
      return { success: false, error: "Transaction not found" }
    }

    const userUploadsDirectory = await getUserUploadsDirectory(user)

    const totalFileSize = entries.reduce((acc, file) => acc + (file instanceof File ? file.size : 0), 0)
    if (!isEnoughStorageToUploadFile(user, totalFileSize)) {
      return { success: false, error: `Insufficient storage to upload new files` }
    }

    const { stored, ...result } = await storeUploadedFiles({
      userId: user.id,
      uploadsDirectory: userUploadsDirectory,
      entries,
      relativePathFor: (fileId, filename) => getTransactionFileUploadPath(fileId, filename, transaction),
      isReviewed: true,
      transactionId,
    })

    if (stored.length) {
      try {
        await appendTransactionFiles(
          transactionId,
          user.id,
          stored.map((file) => file.id)
        )
      } catch (error) {
        // the transaction was deleted meanwhile or the write failed: staged rows and bytes would be orphans
        await discardStoredFiles(user.id, userUploadsDirectory, stored)
        throw error
      }

      const storageUsed = await getDirectorySize(userUploadsDirectory)
      await updateUser(user.id, { storageUsed })
      revalidatePath(`/transactions/${transactionId}`)
    }

    return { ...uploadOutcome(result), data: result }
  } catch (error) {
    console.error("Upload error:", error)
    return { success: false, error: "File upload failed" }
  }
}

export async function bulkDeleteTransactionsAction(transactionIds: string[]) {
  try {
    const user = await getCurrentUser()
    const { files } = await bulkDeleteTransactions(transactionIds, user.id)
    await unlinkDeletedFiles(user, files)
    revalidatePath("/transactions")
    return { success: true }
  } catch (error) {
    console.error("Failed to delete transactions:", error)
    return { success: false, error: "Failed to delete transactions" }
  }
}

export async function bulkUpdateTransactionsAction(
  transactionIds: string[],
  patch: unknown
): Promise<ActionState<BulkUpdateResult>> {
  try {
    const user = await getCurrentUser()
    const validated = bulkUpdateSchema.safeParse({ ids: transactionIds, patch })
    if (!validated.success) {
      return { success: false, error: validated.error.issues.map((issue) => issue.message).join("; ") }
    }

    const result = await bulkUpdateTransactions(validated.data.ids, user.id, validated.data.patch)
    revalidatePath("/transactions")
    return { success: true, data: result }
  } catch (error) {
    console.error("Failed to update transactions:", error)
    const message = error instanceof Error ? error.message : ""
    const known = ["Unknown category", "Unknown project"].includes(message)
    return { success: false, error: known ? message : "Failed to update transactions" }
  }
}

export async function updateFieldVisibilityAction(fieldCode: string, isVisible: boolean) {
  try {
    const user = await getCurrentUser()
    await updateField(user.id, fieldCode, {
      isVisibleInList: isVisible,
    })
    return { success: true }
  } catch (error) {
    console.error("Failed to update field visibility:", error)
    return { success: false, error: "Failed to update field visibility" }
  }
}
