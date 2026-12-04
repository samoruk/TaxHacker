import { prisma } from "@/lib/db"
import { fullPathForFile } from "@/lib/files"
import { sha256Hex } from "@/lib/files/hash"
import { orphanFileIds } from "@/lib/files/hash-holder"
import { sourceHashOf } from "@/lib/files/source-hash"
import { planRename, ProductItemRow } from "@/lib/items/aggregate"
import {
  itemDataLockKey,
  itemFillWrites,
  ItemRebuildPreview,
  ItemRebuildResult,
  planFileHashes,
  planItemRebuild,
  planLegacyRename,
  planSubCategoryRemap,
  SubCategoryRemap,
} from "@/lib/items/rebuild"
import { enrichItems } from "@/lib/items/enrich"
import { ItemSum } from "@/lib/items/reconcile"
import { mergeExtraItems, toItemRow } from "@/lib/items/replace"
import { chunk } from "@/lib/utils"
import { Prisma, TransactionItem, User } from "@prisma/client"
import { readFile } from "fs/promises"

const REBUILD_TIMEOUT_MS = 120_000
const ITEM_QUERY_BATCH = 1000

export type TransactionItemData = {
  name: string
  description?: string
  subCategory?: string
  quantity?: number
  unit?: string
  unitPrice?: number | null
  total?: number | null
  productName?: string | null
  packSize?: number | null
  packUnit?: string | null
}

export const getTransactionItems = async (transactionId: string): Promise<TransactionItem[]> => {
  return await prisma.transactionItem.findMany({
    where: { transactionId },
    orderBy: { createdAt: "asc" },
  })
}

// batched so a large export filter never exceeds the Postgres bind parameter limit
export const getItemsForTransactions = async (userId: string, transactionIds: string[]): Promise<TransactionItem[]> => {
  const items: TransactionItem[] = []
  for (const batch of chunk(transactionIds, ITEM_QUERY_BATCH)) {
    items.push(
      ...(await prisma.transactionItem.findMany({
        where: { transactionId: { in: batch }, transaction: { userId } },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      }))
    )
  }
  return items
}

export const getItemSums = async (userId: string): Promise<ItemSum[]> => {
  const groups = await prisma.transactionItem.groupBy({
    by: ["transactionId"],
    where: { transaction: { userId } },
    _sum: { total: true },
    _count: { _all: true, total: true },
  })
  return groups.map((group) => ({
    transactionId: group.transactionId,
    count: group._count._all,
    sum: group._sum.total ?? 0,
    // _count.total counts non-null totals only
    nullTotals: group._count._all - group._count.total,
  }))
}

export const getProductItemRows = async (userId: string): Promise<ProductItemRow[]> => {
  const items = await prisma.transactionItem.findMany({
    where: { transaction: { userId } },
    select: {
      id: true,
      transactionId: true,
      name: true,
      productName: true,
      quantity: true,
      unit: true,
      unitPrice: true,
      total: true,
      packSize: true,
      packUnit: true,
      subCategory: true,
      transaction: { select: { merchant: true, issuedAt: true, currencyCode: true, type: true } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  })
  return items.map(({ transaction, ...item }) => ({ ...item, ...transaction }))
}

// rename and rebuild serialise per user: either one sees the other's committed rows, never a half-planned state
async function lockItemData(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  // selected through FROM so the result has a column Prisma can read instead of a void value
  await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(hashtext(${itemDataLockKey(userId)}))`
}

export type RenameProductResult = { productKey: string; renamed: number; merged: boolean }

export const renameProduct = async (
  userId: string,
  fromKey: string,
  newName: string,
  { requireExisting = false }: { requireExisting?: boolean } = {}
): Promise<{ success: true; data: RenameProductResult } | { success: false; error: string }> => {
  return await prisma.$transaction(
    async (tx) => {
      await lockItemData(tx, userId)
      // extra.items of item-less transactions is rewritten below, so a concurrent edit must not interleave
      await tx.$queryRaw`SELECT id FROM transactions WHERE user_id = ${userId}::uuid ORDER BY id FOR UPDATE`
      const rows = await tx.transactionItem.findMany({
        where: { transaction: { userId } },
        select: {
          id: true,
          transactionId: true,
          name: true,
          productName: true,
          transaction: { select: { issuedAt: true } },
        },
      })
      const plan = planRename(
        rows.map(({ transaction, ...row }) => ({ ...row, issuedAt: transaction.issuedAt })),
        fromKey,
        newName,
        { requireExisting }
      )
      if (!plan.ok) return { success: false, error: plan.error }

      const itemless = await tx.transaction.findMany({
        where: { userId, items: { none: {} } },
        select: { id: true, extra: true },
      })
      for (const { id, extra } of planLegacyRename(itemless, rows, fromKey, plan.productName)) {
        await tx.transaction.update({ where: { id, userId }, data: { extra: extra as Prisma.InputJsonValue } })
      }

      let renamed = 0
      for (const ids of chunk(plan.ids, ITEM_QUERY_BATCH)) {
        const result = await tx.transactionItem.updateMany({
          where: { id: { in: ids }, transaction: { userId } },
          data: { productName: plan.productName },
        })
        renamed += result.count
      }
      return { success: true, data: { productKey: plan.productKey, renamed, merged: plan.merged } }
    },
    { timeout: 60_000 }
  )
}

// items arrive in cents (form schema already applied); the rest of extra is kept, unlike updateTransaction
export const replaceTransactionItems = async (
  userId: string,
  transactionId: string,
  items: unknown[]
): Promise<{ success: true; data: { items: number } } | { success: false; error: string }> => {
  return await prisma.$transaction(async (tx) => {
    await lockItemData(tx, userId)
    const rows = await tx.$queryRaw<{ extra: Prisma.JsonValue }[]>`
      SELECT extra FROM transactions WHERE id = ${transactionId}::uuid AND user_id = ${userId}::uuid FOR UPDATE
    `
    if (rows.length === 0) return { success: false, error: "Transaction not found" }

    const enriched = enrichItems(items)
    await tx.transaction.update({
      where: { id: transactionId, userId },
      data: {
        extra: mergeExtraItems(rows[0].extra, enriched) as Prisma.InputJsonObject,
        items: { deleteMany: {}, create: enriched.map(toItemRow) },
      },
    })
    return { success: true, data: { items: enriched.length } }
  })
}

export const createTransactionItem = async (
  transactionId: string,
  data: TransactionItemData
): Promise<TransactionItem> => {
  return await prisma.transactionItem.create({
    data: {
      ...data,
      transaction: { connect: { id: transactionId } },
    },
  })
}

export const updateTransactionItem = async (
  id: string,
  data: Partial<TransactionItemData>
): Promise<TransactionItem> => {
  return await prisma.transactionItem.update({
    where: { id },
    data,
  })
}

export const deleteTransactionItem = async (id: string): Promise<TransactionItem> => {
  return await prisma.transactionItem.delete({
    where: { id },
  })
}

export const deleteTransactionItems = async (transactionId: string): Promise<number> => {
  const result = await prisma.transactionItem.deleteMany({
    where: { transactionId },
  })
  return result.count
}

// file bytes are hashed before the DB transaction so disk reads do not hold its locks
async function hashUnhashedFiles(user: User): Promise<{ computed: Map<string, string>; unreadable: number }> {
  const files = await prisma.file.findMany({
    where: { userId: user.id, contentHash: null },
    select: { id: true, path: true, metadata: true },
  })
  const computed = new Map<string, string>()
  let unreadable = 0
  for (const file of files) {
    try {
      const fullPath = await fullPathForFile(user, file)
      if (!fullPath) throw new Error("path is outside the attachments area")
      const bytes = await readFile(fullPath)
      // a converted upload keeps its original digest, so a re-uploaded original is still a duplicate after restore
      computed.set(file.id, sourceHashOf(file.metadata) ?? sha256Hex(bytes))
    } catch (error) {
      console.error(`Rebuild could not read file ${file.id}:`, error)
      unreadable++
    }
  }
  return { computed, unreadable }
}

async function subCategoryRemap(client: Prisma.TransactionClient, userId: string): Promise<SubCategoryRemap[]> {
  const groups = await client.transactionItem.groupBy({
    by: ["subCategory"],
    where: { transaction: { userId } },
    _count: { _all: true },
  })
  return planSubCategoryRemap(groups.map((group) => ({ value: group.subCategory, count: group._count._all })))
}

export const previewItemRebuild = async (userId: string): Promise<ItemRebuildPreview> => {
  return { subCategoryRemap: await subCategoryRemap(prisma, userId) }
}

export const rebuildItemData = async (user: User): Promise<ItemRebuildResult> => {
  const { computed, unreadable } = await hashUnhashedFiles(user)

  return await prisma.$transaction(
    async (tx) => {
      await lockItemData(tx, user.id)
      // locks the user's transactions so a concurrent item save cannot land between the plan and its writes
      await tx.$queryRaw`SELECT id FROM transactions WHERE user_id = ${user.id}::uuid ORDER BY id FOR UPDATE`
      const transactions = await tx.transaction.findMany({
        where: { userId: user.id },
        select: { id: true, extra: true, files: true },
      })
      const items = await tx.transactionItem.findMany({
        where: { transaction: { userId: user.id } },
        select: {
          id: true,
          transactionId: true,
          name: true,
          quantity: true,
          unit: true,
          unitPrice: true,
          total: true,
          productName: true,
          packSize: true,
          packUnit: true,
        },
      })
      const files = await tx.file.findMany({
        where: { userId: user.id },
        select: { id: true, filename: true, createdAt: true, contentHash: true, isReviewed: true },
      })

      const plan = planItemRebuild(transactions, items, files)
      const orphans = orphanFileIds(
        files,
        transactions.map((transaction) => transaction.files),
        new Date()
      )
      const hashes = planFileHashes(files, computed, orphans)

      const rows: Prisma.TransactionItemCreateManyInput[] = plan.create.flatMap(({ transactionId, items }) =>
        items.map((item) => ({
          transactionId,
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
        }))
      )
      const created = rows.length > 0 ? (await tx.transactionItem.createMany({ data: rows })).count : 0

      let itemsFilled = 0
      for (const fill of plan.fill) {
        let written = 0
        for (const { where, data } of itemFillWrites(fill)) {
          written += (await tx.transactionItem.updateMany({ where, data })).count
        }
        if (written > 0) itemsFilled++
      }

      const remapped: SubCategoryRemap[] = []
      for (const { from, to } of await subCategoryRemap(tx, user.id)) {
        const { count } = await tx.transactionItem.updateMany({
          where: { subCategory: from, transaction: { userId: user.id } },
          data: { subCategory: to },
        })
        if (count > 0) remapped.push({ from, to, count })
      }

      // an orphan only gives up its hash here; its row and bytes stay
      for (const { id, contentHash } of hashes.release) {
        await tx.file.updateMany({ where: { id, userId: user.id, contentHash }, data: { contentHash: null } })
      }
      let filesHashed = 0
      for (const { id, contentHash } of hashes.assign) {
        const result = await tx.file.updateMany({
          where: { id, userId: user.id, contentHash: null },
          data: { contentHash },
        })
        filesHashed += result.count
      }

      const filenames = new Map(files.map((file) => [file.id, file.filename]))
      return {
        transactionsWithNewItems: created > 0 ? plan.create.length : 0,
        itemsCreated: created,
        itemsFilled,
        subCategoryRemap: remapped,
        filesHashed,
        unreadableFiles: unreadable,
        duplicateFiles: hashes.duplicates.map(({ id, sameAs, heldBefore }) => ({
          id,
          filename: filenames.get(id) ?? "",
          sameAs,
          sameAsFilename: filenames.get(sameAs) ?? "",
          heldBefore,
        })),
      }
    },
    { timeout: REBUILD_TIMEOUT_MS }
  )
}
