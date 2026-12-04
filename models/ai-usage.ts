import "server-only"

import { AiUsageRow, normalizeUsageRow } from "@/lib/ai-usage/row"
import { prisma } from "@/lib/db"
import { AiUsage } from "@prisma/client"

export const createAiUsage = async (row: AiUsageRow): Promise<AiUsage> => {
  return await prisma.aiUsage.create({ data: normalizeUsageRow(row) })
}

export const getAiUsage = async (userId: string, from?: Date): Promise<AiUsage[]> => {
  return await prisma.aiUsage.findMany({
    where: { userId, ...(from ? { createdAt: { gte: from } } : {}) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  })
}
