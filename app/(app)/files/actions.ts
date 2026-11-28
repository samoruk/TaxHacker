"use server"

import { ActionState } from "@/lib/actions"
import { getCurrentUser } from "@/lib/auth"
import { getDirectorySize, getUserUploadsDirectory, isEnoughStorageToUploadFile, unsortedFilePath } from "@/lib/files"
import { storeUploadedFiles } from "@/lib/files/upload"
import { UploadResult, uploadOutcome } from "@/lib/files/upload-result"
import { updateUser } from "@/models/users"
import { revalidatePath } from "next/cache"

export async function uploadFilesAction(formData: FormData): Promise<ActionState<UploadResult>> {
  try {
    const user = await getCurrentUser()
    const entries = formData.getAll("files")

    const userUploadsDirectory = await getUserUploadsDirectory(user)

    const totalFileSize = entries.reduce((acc, file) => acc + (file instanceof File ? file.size : 0), 0)
    if (!isEnoughStorageToUploadFile(user, totalFileSize)) {
      return { success: false, error: `Insufficient storage to upload these files` }
    }

    const { stored, ...result } = await storeUploadedFiles({
      userId: user.id,
      uploadsDirectory: userUploadsDirectory,
      entries,
      relativePathFor: unsortedFilePath,
      isReviewed: false,
    })

    if (stored.length) {
      const storageUsed = await getDirectorySize(userUploadsDirectory)
      await updateUser(user.id, { storageUsed })
      revalidatePath("/unsorted")
    }

    return { ...uploadOutcome(result), data: result }
  } catch (error) {
    console.error("Upload error:", error)
    return { success: false, error: "File upload failed" }
  }
}
