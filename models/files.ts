import "server-only"

import { prisma } from "@/lib/db"
import { Prisma } from "@prisma/client"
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

export const createFile = async (userId: string, data: any) => {
  return await prisma.file.create({
    data: {
      ...data,
      userId,
    },
  })
}

// only an unreviewed file takes a result, so a slow analysis cannot land on a file saved or deleted meanwhile
export const saveFileAnalysis = async (id: string, userId: string, analysis: Prisma.InputJsonValue) => {
  const result = await prisma.file.updateMany({
    where: { id, userId, isReviewed: false },
    data: { analysis },
  })
  return result.count
}

export const updateFile = async (id: string, userId: string, data: any) => {
  return await prisma.file.update({
    where: { id, userId },
    data,
  })
}

export const deleteFile = async (id: string, userId: string) => {
  const file = await getFileById(id, userId)
  if (!file) {
    return
  }

  try {
    await unlink(path.resolve(path.normalize(file.path)))
  } catch (error) {
    console.error("Error deleting file:", error)
  }

  return await prisma.file.delete({
    where: { id, userId },
  })
}
