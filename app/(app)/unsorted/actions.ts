"use server"

import { transactionFormSchema } from "@/forms/transactions"
import { ActionState } from "@/lib/actions"
import { getCurrentUser } from "@/lib/auth"
import { DUPLICATE_FOUND, splitConfirmDuplicate } from "@/lib/duplicates/confirm"
import { prisma } from "@/lib/db"
import { ClaimableFile, claimRefusal, FILE_NOT_FOUND, saveClaimedFile } from "@/lib/files/claim"
import { deleteUnsortedFile, getFileById, unlinkStoredFile } from "@/models/files"
import { checkDuplicateTransaction, createTransaction } from "@/models/transactions"
import { Prisma, Transaction } from "@prisma/client"
import { revalidatePath } from "next/cache"

export async function saveFileAsTransactionAction(
  _prevState: ActionState<Transaction> | null,
  formData: FormData
): Promise<ActionState<Transaction>> {
  try {
    const user = await getCurrentUser()
    const { confirmed, entries } = splitConfirmDuplicate(formData)

    const parsedFormData = {
      ...entries,
      items: formData.get('items')
        ? (typeof formData.get('items') === 'string'
          ? JSON.parse(formData.get('items') as string)
          : formData.get('items'))
        : []
    }

    console.log("Saving file as transaction...", parsedFormData)

    const validatedForm = transactionFormSchema.safeParse(parsedFormData)

    console.log("Validated form data:", validatedForm)

    if (!validatedForm.success) {
      return { success: false, error: validatedForm.error.message }
    }

    const fileId = formData.get("fileId")
    const file = typeof fileId === "string" && fileId ? await getFileById(fileId, user.id) : null
    const refusal = claimRefusal(file)
    if (refusal || !file) return { success: false, error: refusal ?? FILE_NOT_FOUND }

    // the duplicate answer goes back before anything is written or moved, so Cancel leaves no trace
    if (!confirmed) {
      const duplicates = await checkDuplicateTransaction(user.id, validatedForm.data)
      if (duplicates) return { success: false, error: DUPLICATE_FOUND, duplicates }
    }

    const result = await saveClaimedFile<Prisma.TransactionClient, ClaimableFile, Transaction>({
      transaction: (work) => prisma.$transaction(work, { timeout: 30_000 }),
      lockFile: async (tx) => {
        const rows = await tx.$queryRaw<ClaimableFile[]>`
          SELECT id, path, is_reviewed AS "isReviewed" FROM files
          WHERE id = ${file.id}::uuid AND user_id = ${user.id}::uuid FOR UPDATE
        `
        return rows[0] ?? null
      },
      createTransaction: (tx) => createTransaction(user.id, validatedForm.data, tx),
      finish: async (tx, claimed, transaction) => {
        // the stored analysis holds the full OCR text, which the transaction now keeps
        await tx.file.update({
          where: { id: claimed.id, userId: user.id },
          data: { isReviewed: true, analysis: Prisma.DbNull },
        })
        await tx.transaction.update({ where: { id: transaction.id, userId: user.id }, data: { files: [claimed.id] } })
      },
    })

    if (!result.saved) return { success: false, error: result.error }

    revalidatePath("/unsorted")
    revalidatePath("/transactions")

    return { success: true, data: result.transaction }
  } catch (error) {
    console.error("Failed to save transaction:", error)
    return { success: false, error: `Failed to save transaction: ${error}` }
  }
}

export async function deleteUnsortedFileAction(
  _prevState: ActionState<Transaction> | null,
  fileId: string
): Promise<ActionState<Transaction>> {
  try {
    const user = await getCurrentUser()
    const result = await deleteUnsortedFile(fileId, user.id)
    if (!result.deleted) return { success: false, error: result.error }
    await unlinkStoredFile(user, result.file)
    revalidatePath("/unsorted")
    return { success: true }
  } catch (error) {
    console.error("Failed to delete file:", error)
    return { success: false, error: "Failed to delete file" }
  }
}
