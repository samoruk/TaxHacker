import "server-only"

import { prisma } from "@/lib/db"
import { fullPathForFile, getUserUploadsDirectory } from "@/lib/files"
import { ClaimableFile, claimRefusal, FILE_NOT_FOUND } from "@/lib/files/claim"
import { holderPlace, KnownHolder } from "@/lib/files/hash-holder"
import { Prisma, User } from "@prisma/client"
import { unlink } from "fs/promises"
import path from "path"
import { cache } from "react"
import { getTransactionById } from "./transactions"

// analysis is left out: these rows go to client components, and the stored output holds the full OCR text
export const getUnsortedFiles = cache(async (userId: string) => {
  return await prisma.file.findMany({
    where: {
      isReviewed: false,
      userId,
    },
    omit: { analysis: true },
    orderBy: {
      createdAt: "desc",
    },
  })
})

export const getUnsortedFileAnalyses = cache(async (userId: string) => {
  return await prisma.file.findMany({
    where: {
      isReviewed: false,
      userId,
      analysis: { not: Prisma.DbNull },
    },
    select: { id: true, analysis: true },
  })
})

export const getUnsortedFilesCount = cache(async (userId: string) => {
  return await prisma.file.count({
    where: {
      isReviewed: false,
      userId,
    },
  })
})

export const getFileById = cache(async (id: string, userId: string) => {
  return await prisma.file.findFirst({
    where: { id, userId },
  })
})

export const getFilesByTransactionId = cache(async (id: string, userId: string) => {
  const transaction = await getTransactionById(id, userId)
  if (transaction && transaction.files) {
    return await prisma.file.findMany({
      where: {
        id: {
          in: transaction.files as string[],
        },
        userId,
      },
      omit: { analysis: true },
      orderBy: {
        createdAt: "asc",
      },
    })
  }
  return []
})

export type FileHashOwner = KnownHolder & { contentHash: string }

export const getFilesByHashes = async (userId: string, hashes: string[]): Promise<FileHashOwner[]> => {
  if (!hashes.length) return []
  const files = await prisma.file.findMany({
    where: { userId, contentHash: { in: hashes } },
    select: { id: true, contentHash: true, isReviewed: true, createdAt: true },
  })
  const now = new Date()
  return await Promise.all(
    files.map(async (file) => {
      const transaction = file.isReviewed
        ? await prisma.transaction.findFirst({
            where: { userId, files: { array_contains: [file.id] } },
            select: { id: true },
          })
        : null
      const transactionId = transaction?.id ?? null
      const place = holderPlace({ isReviewed: file.isReviewed, transactionId, createdAt: file.createdAt }, now)
      return { id: file.id, contentHash: file.contentHash ?? "", transactionId, place }
    })
  )
}

export const createFile = async (userId: string, data: any) => {
  return await prisma.file.create({
    data: {
      ...data,
      userId,
    },
  })
}

// clearing the orphan's hash and creating the new row commit together, so the unique (user, hash) index holds
export const createFileReplacingStaleHash = async (userId: string, data: any, staleFileId: string) => {
  const [, record] = await prisma.$transaction([
    prisma.file.updateMany({
      where: { id: staleFileId, userId, isReviewed: true, contentHash: data.contentHash },
      data: { contentHash: null },
    }),
    prisma.file.create({ data: { ...data, userId } }),
  ])
  return record
}

// only an unreviewed file takes a result, so a slow analysis cannot land on a file saved or deleted meanwhile
export const saveFileAnalysis = async (id: string, userId: string, analysis: Prisma.InputJsonValue) => {
  const result = await prisma.file.updateMany({
    where: { id, userId, isReviewed: false },
    data: { analysis },
  })
  return result.count
}

export const deleteFileRows = async (userId: string, ids: string[]) => {
  if (!ids.length) return 0
  const result = await prisma.file.deleteMany({ where: { userId, id: { in: ids } } })
  return result.count
}

export const updateFile = async (id: string, userId: string, data: any) => {
  return await prisma.file.update({
    where: { id, userId },
    data,
  })
}

export type DeleteUnsortedResult = { deleted: true; file: { path: string } } | { deleted: false; error: string }

// a save holding the row lock commits isReviewed first, so the delete then refuses instead of removing a saved file
export const deleteUnsortedFile = async (id: string, userId: string): Promise<DeleteUnsortedResult> => {
  return await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<ClaimableFile[]>`
      SELECT id, path, is_reviewed AS "isReviewed" FROM files
      WHERE id = ${id}::uuid AND user_id = ${userId}::uuid FOR UPDATE
    `
    const file = rows[0] ?? null
    const refusal = claimRefusal(file)
    if (refusal || !file) return { deleted: false, error: refusal ?? FILE_NOT_FOUND }
    await tx.file.delete({ where: { id, userId } })
    return { deleted: true, file: { path: file.path } }
  })
}

// bytes go only after the row is gone: a failed unlink leaves an orphan on disk, never a row without bytes
export const unlinkStoredFile = async (user: User, file: { path: string }) => {
  const userUploadsDirectory = path.resolve(await getUserUploadsDirectory(user))
  const fullPath = path.resolve(await fullPathForFile(user, file))
  if (!fullPath.startsWith(userUploadsDirectory + path.sep)) {
    console.error(`Refusing to delete a file outside the uploads directory: ${file.path}`)
    return
  }
  try {
    await unlink(fullPath)
  } catch (error) {
    console.error("Error deleting file:", error)
  }
}
