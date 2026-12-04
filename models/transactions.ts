import { prisma } from "@/lib/db"
import {
  buildDuplicateCheck,
  CANDIDATE_WINDOW_MS,
  DuplicateCheck,
  DuplicateDraft,
  DuplicateRow,
} from "@/lib/duplicates/match"
import { appendFileIds, removeFileId } from "@/lib/files/claim"
import { filesFreedByDelete, listedFileIds } from "@/lib/files/hash-holder"
import { EnrichedItem, enrichItems } from "@/lib/items/enrich"
import { mismatchedTransactionIds } from "@/lib/items/reconcile"
import { BulkPatch, planBulkUpdate } from "@/lib/transactions/bulk-patch"
import { Field, Prisma, Transaction } from "@prisma/client"
import { cache } from "react"
import { getFields } from "./fields"
import { getItemSums } from "./transaction-items"

export type TransactionData = {
  [key: string]: unknown
}

export type TransactionFilters = {
  search?: string
  dateFrom?: string
  dateTo?: string
  ordering?: string
  categoryCode?: string
  projectCode?: string
  itemsCheck?: "mismatch"
  page?: number
}

export type TransactionPagination = {
  limit: number
  offset: number
}

export const getTransactions = cache(
  async (
    userId: string,
    filters?: TransactionFilters,
    pagination?: TransactionPagination
  ): Promise<{
    transactions: Transaction[]
    total: number
  }> => {
    const where: Prisma.TransactionWhereInput = { userId }
    let orderBy: Prisma.TransactionOrderByWithRelationInput = { issuedAt: "desc" }

    if (filters) {
      if (filters.search) {
        where.OR = [
          { name: { contains: filters.search } },
          { merchant: { contains: filters.search } },
          { description: { contains: filters.search } },
          { note: { contains: filters.search } },
          { text: { contains: filters.search } },
        ]
      }

      if (filters.dateFrom || filters.dateTo) {
        where.issuedAt = {
          gte: filters.dateFrom ? new Date(filters.dateFrom) : undefined,
          lte: filters.dateTo ? new Date(filters.dateTo) : undefined,
        }
      }

      if (filters.categoryCode) {
        where.categoryCode = filters.categoryCode
      }

      if (filters.projectCode) {
        where.projectCode = filters.projectCode
      }

      if (filters.itemsCheck === "mismatch") {
        const [rows, sums] = await Promise.all([
          prisma.transaction.findMany({ where: { userId }, select: { id: true, total: true } }),
          getItemSums(userId),
        ])
        where.id = { in: mismatchedTransactionIds(rows, sums) }
      }

      if (filters.ordering) {
        const isDesc = filters.ordering.startsWith("-")
        const field = isDesc ? filters.ordering.slice(1) : filters.ordering
        orderBy = { [field]: isDesc ? "desc" : "asc" }
      }
    }

    if (pagination) {
      const total = await prisma.transaction.count({ where })
      const transactions = await prisma.transaction.findMany({
        where,
        include: {
          category: true,
          project: true,
        },
        orderBy,
        take: pagination?.limit,
        skip: pagination?.offset,
      })
      return { transactions, total }
    } else {
      const transactions = await prisma.transaction.findMany({
        where,
        include: {
          category: true,
          project: true,
        },
        orderBy,
      })
      return { transactions, total: transactions.length }
    }
  }
)

export type TransactionWithRelations = Prisma.TransactionGetPayload<{
  include: { category: true; project: true; items: true }
}>

export const getTransactionById = cache(
  async (id: string, userId: string): Promise<TransactionWithRelations | null> => {
    return await prisma.transaction.findUnique({
      where: { id, userId },
      include: {
        category: true,
        project: true,
        items: true,
      },
    })
  }
)

function toItemRow(item: EnrichedItem): Prisma.TransactionItemCreateWithoutTransactionInput {
  return {
    name: item.name,
    description: item.description,
    subCategory: item.subCategory,
    quantity: item.quantity ?? undefined,
    unit: item.unit,
    unitPrice: item.unitPrice,
    total: item.total,
    productName: item.productName,
    packSize: item.packSize,
    packUnit: item.packUnit,
  }
}

export const createTransaction = async (
  userId: string,
  data: TransactionData,
  db: Prisma.TransactionClient = prisma
): Promise<Transaction> => {
  const items = enrichItems(data.items)
  // the extra.items mirror is split out of the same enriched list the relation rows are built from
  const { standard, extra } = await splitTransactionDataExtraFields(
    data.items === undefined ? data : { ...data, items },
    userId
  )

  console.log("createTransaction - transactionItems", JSON.stringify(items))
  const transactionItems = items.map(toItemRow)

  return await db.transaction.create({
    data: {
      ...standard,
      extra: extra,
      userId,
      items: {
        create: transactionItems,
      },
    },
    include: {
      items: true,
    },
  })
}

export const updateTransaction = async (id: string, userId: string, data: TransactionData): Promise<Transaction> => {
  const { standard, extra } = await splitTransactionDataExtraFields(data, userId)

  // If items are provided in the update data, replace existing items
  if (data.items !== undefined) {
    const itemsData = enrichItems(data.items)
    const transactionItems = itemsData.map(toItemRow)
    return await prisma.transaction.update({
      where: { id, userId },
      data: {
        ...standard,
        // extra.items mirrors the relation so a cleared list cannot come back through the Edit fallback
        extra: { ...(extra as Prisma.InputJsonObject), items: itemsData as Prisma.InputJsonArray },
        items: {
          // remove all existing items, then create new ones atomically
          deleteMany: {},
          create: transactionItems,
        },
      },
      include: {
        items: true,
      },
    })
  }

  // the Edit form has no items input: carry extra.items forward, the restored rows keep items only there
  return await prisma.$transaction(async (tx) => {
    // row lock so a concurrent save cannot slip new items in between this read and the update
    const rows = await tx.$queryRaw<{ extra: Prisma.JsonValue }[]>`
      SELECT extra FROM transactions WHERE id = ${id}::uuid AND user_id = ${userId}::uuid FOR UPDATE
    `
    const currentExtra = rows[0]?.extra
    const keptItems =
      currentExtra && typeof currentExtra === "object" && !Array.isArray(currentExtra) ? currentExtra.items : undefined

    return await tx.transaction.update({
      where: { id, userId },
      data: {
        ...standard,
        extra:
          keptItems === undefined
            ? extra
            : { ...(extra as Prisma.InputJsonObject), items: keptItems as Prisma.InputJsonValue },
      },
      include: {
        items: true,
      },
    })
  })
}

// the list is read under the row lock, so two concurrent attachments both end up in it
export const appendTransactionFiles = async (id: string, userId: string, fileIds: string[]): Promise<Transaction> => {
  return await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ files: Prisma.JsonValue }[]>`
      SELECT files FROM transactions WHERE id = ${id}::uuid AND user_id = ${userId}::uuid FOR UPDATE
    `
    if (!rows.length) throw new Error("Transaction not found")
    return await tx.transaction.update({
      where: { id, userId },
      data: { files: appendFileIds(rows[0].files, fileIds) },
    })
  })
}

export type DetachFileResult =
  | { detached: true; transaction: Transaction; file: { path: string } | null }
  | { detached: false; error: string }

// same row lock as appendTransactionFiles, so a removal never drops a file attached meanwhile
export const detachTransactionFile = async (id: string, userId: string, fileId: string): Promise<DetachFileResult> => {
  return await prisma.$transaction(async (tx) => {
    const rows = await tx.$queryRaw<{ files: Prisma.JsonValue }[]>`
      SELECT files FROM transactions WHERE id = ${id}::uuid AND user_id = ${userId}::uuid FOR UPDATE
    `
    if (!rows.length) return { detached: false, error: "Transaction not found" }
    const { files, removed } = removeFileId(rows[0].files, fileId)
    if (!removed) return { detached: false, error: "File is not attached to this transaction" }
    const transaction = await tx.transaction.update({ where: { id, userId }, data: { files } })
    const file = await tx.file.findFirst({ where: { id: fileId, userId }, select: { path: true } })
    if (file) await tx.file.delete({ where: { id: fileId, userId } })
    return { detached: true, transaction, file }
  })
}

export type DeleteTransactionsResult = { count: number; files: { path: string }[] }

// rows go in one DB transaction and the caller unlinks the returned paths after commit, so a rollback keeps bytes
export const bulkDeleteTransactions = async (ids: string[], userId: string): Promise<DeleteTransactionsResult> => {
  if (!ids.length) return { count: 0, files: [] }
  return await prisma.$transaction(
    async (tx) => {
      const rows = await tx.$queryRaw<{ id: string; files: Prisma.JsonValue }[]>`
        SELECT id, files FROM transactions
        WHERE user_id = ${userId}::uuid AND id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE
      `
      if (!rows.length) return { count: 0, files: [] }
      // transaction items are deleted by ON DELETE CASCADE
      const { count } = await tx.transaction.deleteMany({
        where: { userId, id: { in: rows.map((row) => row.id) } },
      })
      const listed = [...listedFileIds(rows.map((row) => row.files))]
      const remaining = listed.length
        ? await tx.$queryRaw<{ files: Prisma.JsonValue }[]>`
            SELECT files FROM transactions
            WHERE user_id = ${userId}::uuid
              AND CASE WHEN jsonb_typeof(files) = 'array'
                THEN EXISTS (SELECT 1 FROM jsonb_array_elements_text(files) AS f(id) WHERE f.id = ANY(${listed}::text[]))
                ELSE false END
          `
        : []
      const freed = filesFreedByDelete(
        rows.map((row) => row.files),
        remaining.map((row) => row.files)
      )
      if (!freed.length) return { count, files: [] }
      const files = await tx.file.findMany({ where: { userId, id: { in: freed } }, select: { path: true } })
      await tx.file.deleteMany({ where: { userId, id: { in: freed } } })
      return { count, files }
    },
    { timeout: 60_000 }
  )
}

export const deleteTransaction = async (id: string, userId: string): Promise<DeleteTransactionsResult> => {
  return await bulkDeleteTransactions([id], userId)
}

export const findDuplicateCandidates = async (
  userId: string,
  draft: DuplicateDraft
): Promise<(DuplicateRow & { itemsCount: number })[]> => {
  const { total, issuedAt } = draft
  if (typeof total !== "number" || !Number.isFinite(total)) return []
  if (!(issuedAt instanceof Date) || isNaN(issuedAt.getTime())) return []

  const rows = await prisma.transaction.findMany({
    where: {
      userId,
      total: { gte: total - 1, lte: total + 1 },
      issuedAt: {
        gte: new Date(issuedAt.getTime() - CANDIDATE_WINDOW_MS),
        lte: new Date(issuedAt.getTime() + CANDIDATE_WINDOW_MS),
      },
    },
    select: {
      id: true,
      merchant: true,
      total: true,
      currencyCode: true,
      issuedAt: true,
      extra: true,
      _count: { select: { items: true } },
    },
    take: 100,
  })

  return rows.map(({ extra, _count, ...row }) => {
    const legacyItems = extra && typeof extra === "object" && !Array.isArray(extra) ? extra.items : undefined
    return { ...row, itemsCount: _count.items || (Array.isArray(legacyItems) ? legacyItems.length : 0) }
  })
}

export const checkDuplicateTransaction = async (
  userId: string,
  data: TransactionData,
  excludeId?: string
): Promise<DuplicateCheck | null> => {
  const draft: DuplicateDraft = {
    merchant: typeof data.merchant === "string" ? data.merchant : null,
    total: typeof data.total === "number" ? data.total : null,
    currencyCode: typeof data.currencyCode === "string" ? data.currencyCode : null,
    issuedAt: data.issuedAt instanceof Date ? data.issuedAt : null,
  }
  const rows = await findDuplicateCandidates(userId, draft)
  return buildDuplicateCheck(draft, Array.isArray(data.items) ? data.items.length : 0, rows, excludeId)
}

export type BulkUpdateResult = { updated: number; skipped: number; missing: number }

export const bulkUpdateTransactions = async (
  ids: string[],
  userId: string,
  patch: BulkPatch
): Promise<BulkUpdateResult> => {
  return await prisma.$transaction(
    async (tx) => {
      if (patch.categoryCode && !(await tx.category.findFirst({ where: { userId, code: patch.categoryCode } }))) {
        throw new Error("Unknown category")
      }
      if (patch.projectCode && !(await tx.project.findFirst({ where: { userId, code: patch.projectCode } }))) {
        throw new Error("Unknown project")
      }

      // relative dates are computed from the locked rows, so two concurrent shifts apply one after the other
      await tx.$queryRaw`
        SELECT id FROM transactions WHERE user_id = ${userId}::uuid AND id = ANY(${ids}::uuid[]) ORDER BY id FOR UPDATE
      `
      const rows = await tx.transaction.findMany({
        where: { id: { in: ids }, userId },
        select: { id: true, issuedAt: true },
      })
      const { updates, skipped } = planBulkUpdate(rows, patch)
      for (const { id, data } of updates) {
        await tx.transaction.update({ where: { id, userId }, data })
      }
      return { updated: updates.length, skipped, missing: new Set(ids).size - rows.length }
    },
    { timeout: 60_000 }
  )
}

const splitTransactionDataExtraFields = async (
  data: TransactionData,
  userId: string
): Promise<{ standard: TransactionData; extra: Prisma.InputJsonValue }> => {
  const fields = await getFields(userId)
  const fieldMap = fields.reduce(
    (acc, field) => {
      acc[field.code] = field
      return acc
    },
    {} as Record<string, Field>
  )

  const standard: Omit<Partial<Transaction>, "extra"> = {}
  const extra: Record<string, unknown> = {}

  Object.entries(data).forEach(([key, value]) => {
    const fieldDef = fieldMap[key]
    if (fieldDef) {
      if (fieldDef.isExtra) {
        extra[key] = value
      } else {
        standard[key as keyof Omit<Transaction, "extra">] = value as any
      }
    }
  })

  return { standard, extra: extra as Prisma.InputJsonValue }
}
