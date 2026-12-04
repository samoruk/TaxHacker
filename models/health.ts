import "server-only"

import { prisma } from "@/lib/db"
import { HealthCheck, healthProblemCount, infoChecks, ProblemData, problemChecks } from "@/lib/health/checks"
import { getSettings } from "./settings"
import { getItemSums, getProductItemRows } from "./transaction-items"

async function getProblemData(userId: string): Promise<ProblemData> {
  const [transactions, sums, files] = await Promise.all([
    prisma.transaction.findMany({
      where: { userId },
      select: { id: true, total: true, merchant: true, issuedAt: true, createdAt: true, files: true },
    }),
    getItemSums(userId),
    prisma.file.findMany({
      where: { userId },
      select: { id: true, filename: true, isReviewed: true, createdAt: true },
    }),
  ])
  return { transactions, sums, files }
}

export const getHealthChecks = async (userId: string): Promise<HealthCheck[]> => {
  const [problemData, rows, settings] = await Promise.all([
    getProblemData(userId),
    getProductItemRows(userId),
    getSettings(userId),
  ])
  const now = new Date()
  return [
    ...problemChecks(problemData, now),
    ...infoChecks({ transactions: problemData.transactions, sums: problemData.sums, rows, settings }),
  ]
}

export const getHealthProblemCount = async (userId: string): Promise<number> => {
  return healthProblemCount(problemChecks(await getProblemData(userId), new Date()))
}
