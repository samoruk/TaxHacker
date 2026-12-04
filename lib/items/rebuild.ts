import { itemProductKey } from "@/lib/items/aggregate"
import { EnrichedItem, enrichItem, ItemInput } from "@/lib/items/enrich"
import { PackUnit } from "@/lib/items/parse"
import { normalizeSubCategory, SubCategory } from "@/lib/items/sub-categories"

export type RebuildTransaction = { id: string; extra: unknown }

export type RebuildItem = {
  id: string
  transactionId: string
  name: string
  quantity: number | null
  unit: string | null
  unitPrice: number | null
  total: number | null
  productName: string | null
  packSize: number | null
  packUnit: string | null
}

export type RebuildFile = { id: string; createdAt: Date; contentHash: string | null }

export type ItemFill = { id: string; productName?: string; packSize?: number; packUnit?: PackUnit; unitPrice?: number }

export type ItemRebuildPlan = {
  create: { transactionId: string; items: EnrichedItem[] }[]
  fill: ItemFill[]
  filesToHash: string[]
}

export type FileHashPlan = {
  release: { id: string; contentHash: string }[]
  assign: { id: string; contentHash: string }[]
  duplicates: { id: string; sameAs: string; heldBefore: boolean }[]
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function finite(value: unknown): number | null {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value
  return typeof number === "number" && Number.isFinite(number) ? number : null
}

function cents(value: unknown): number | null {
  const number = finite(value)
  return number === null ? null : Math.round(number)
}

function text(value: unknown): string | null {
  return typeof value === "string" ? value : null
}

// extra.items was written after the form's raw-to-cents conversion, so its money is already in cents
function legacyItem(item: unknown): ItemInput | null {
  if (!isPlainObject(item) || typeof item.name !== "string" || item.name.trim() === "") return null
  return {
    name: item.name.trim(),
    description: text(item.description),
    subCategory: text(item.subCategory),
    // the row's quantity column defaults to 1, so the unit price is derived from the quantity it will hold
    quantity: finite(item.quantity) ?? 1,
    unit: text(item.unit),
    unitPrice: cents(item.unitPrice),
    total: cents(item.total),
    productName: text(item.productName),
    packSize: finite(item.packSize),
    packUnit: text(item.packUnit),
  }
}

function legacyItems(extra: unknown): ItemInput[] {
  if (!isPlainObject(extra) || !Array.isArray(extra.items)) return []
  return extra.items.map(legacyItem).filter((item): item is ItemInput => item !== null)
}

export function itemDataLockKey(userId: string): string {
  return `item-data:${userId}`
}

// the rebuild turns extra.items of item-less transactions into rows later, so a rename names them there too
export function planLegacyRename(
  transactions: RebuildTransaction[],
  items: Pick<RebuildItem, "transactionId">[],
  fromKey: string,
  productName: string
): { id: string; extra: Record<string, unknown> }[] {
  const withRows = new Set(items.map((item) => item.transactionId))
  return transactions.flatMap(({ id, extra }) => {
    if (withRows.has(id) || !isPlainObject(extra) || !Array.isArray(extra.items)) return []
    let changed = false
    const renamed = extra.items.map((raw) => {
      const item = legacyItem(raw)
      if (!item || itemProductKey(enrichItem(item)) !== fromKey) return raw
      changed = true
      return { ...(raw as Record<string, unknown>), productName }
    })
    return changed ? [{ id, extra: { ...extra, items: renamed } }] : []
  })
}

function fillFor(item: RebuildItem): ItemFill | null {
  const enriched = enrichItem({
    name: item.name,
    quantity: item.quantity,
    unit: item.unit,
    unitPrice: item.unitPrice,
    total: item.total,
  })
  const fill: ItemFill = { id: item.id }
  if (item.productName === null && enriched.productName) fill.productName = enriched.productName
  // the pack is filled as a pair so a half-set model value is never mixed with a parser value
  if (item.packSize === null && item.packUnit === null && enriched.packSize !== null && enriched.packUnit !== null) {
    fill.packSize = enriched.packSize
    fill.packUnit = enriched.packUnit
  }
  if (item.unitPrice === null && enriched.unitPrice !== null) fill.unitPrice = enriched.unitPrice
  return Object.keys(fill).length > 1 ? fill : null
}

export type ItemFillWrite =
  | { where: { id: string; productName: null }; data: { productName: string } }
  | { where: { id: string; packSize: null; packUnit: null }; data: { packSize: number; packUnit: PackUnit } }
  | { where: { id: string; unitPrice: null }; data: { unitPrice: number } }

// each write re-checks its own columns are still empty, so a rename saved after the plan is never overwritten
export function itemFillWrites({ id, productName, packSize, packUnit, unitPrice }: ItemFill): ItemFillWrite[] {
  const writes: ItemFillWrite[] = []
  if (productName !== undefined) writes.push({ where: { id, productName: null }, data: { productName } })
  if (packSize !== undefined && packUnit !== undefined) {
    writes.push({ where: { id, packSize: null, packUnit: null }, data: { packSize, packUnit } })
  }
  if (unitPrice !== undefined) writes.push({ where: { id, unitPrice: null }, data: { unitPrice } })
  return writes
}

export function planItemRebuild(
  transactions: RebuildTransaction[],
  items: RebuildItem[],
  files: RebuildFile[]
): ItemRebuildPlan {
  const withRows = new Set(items.map((item) => item.transactionId))
  const create = transactions
    .filter((transaction) => !withRows.has(transaction.id))
    .map((transaction) => ({ transactionId: transaction.id, items: legacyItems(transaction.extra).map(enrichItem) }))
    .filter((entry) => entry.items.length > 0)

  const fill = items.map(fillFor).filter((entry): entry is ItemFill => entry !== null)
  const filesToHash = files.filter((file) => file.contentHash === null).map((file) => file.id)
  return { create, fill, filesToHash }
}

function byAge(a: RebuildFile, b: RebuildFile): number {
  return a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id)
}

// identical bytes keep one hash because (user_id, content_hash) is unique: the oldest file, or the file holding it;
// a live (listed or Unsorted) file always wins over an orphan, which only keeps or gets a hash no live file shares
export function planFileHashes(
  files: RebuildFile[],
  computed: Map<string, string>,
  orphans: ReadonlySet<string> = new Set()
): FileHashPlan {
  const holder = new Map<string, string>()
  for (const file of files) {
    if (file.contentHash !== null) holder.set(file.contentHash, file.id)
  }
  const heldBefore = new Set(holder.values())

  const release: FileHashPlan["release"] = []
  const assign: FileHashPlan["assign"] = []
  const duplicates: FileHashPlan["duplicates"] = []
  const liveFirst = (a: RebuildFile, b: RebuildFile) =>
    Number(orphans.has(a.id)) - Number(orphans.has(b.id)) || byAge(a, b)
  for (const file of [...files].sort(liveFirst)) {
    const hash = computed.get(file.id)
    if (file.contentHash !== null || hash === undefined) continue
    const sameAs = holder.get(hash)
    if (sameAs && orphans.has(sameAs) && !orphans.has(file.id)) {
      release.push({ id: sameAs, contentHash: hash })
      duplicates.push({ id: sameAs, sameAs: file.id, heldBefore: false })
      holder.set(hash, file.id)
      assign.push({ id: file.id, contentHash: hash })
    } else if (sameAs) {
      duplicates.push({ id: file.id, sameAs, heldBefore: heldBefore.has(sameAs) })
    } else {
      holder.set(hash, file.id)
      assign.push({ id: file.id, contentHash: hash })
    }
  }
  return { release, assign, duplicates }
}

export type SubCategoryRemap = { from: string; to: SubCategory | null; count: number }

export type ItemRebuildPreview = { subCategoryRemap: SubCategoryRemap[] }

export function planSubCategoryRemap(distinctValues: { value: string | null; count: number }[]): SubCategoryRemap[] {
  const counts = new Map<string, number>()
  for (const { value, count } of distinctValues) {
    if (value === null || normalizeSubCategory(value) === value) continue
    counts.set(value, (counts.get(value) ?? 0) + count)
  }
  return [...counts]
    .map(([from, count]) => ({ from, to: normalizeSubCategory(from), count }))
    .sort((a, b) => b.count - a.count || a.from.localeCompare(b.from))
}

export type ItemRebuildResult = {
  transactionsWithNewItems: number
  itemsCreated: number
  itemsFilled: number
  subCategoryRemap: SubCategoryRemap[]
  filesHashed: number
  unreadableFiles: number
  duplicateFiles: { id: string; filename: string; sameAs: string; sameAsFilename: string; heldBefore: boolean }[]
}

export function rebuildCounters(result: ItemRebuildResult): Record<string, number> {
  return {
    "Transactions given item rows": result.transactionsWithNewItems,
    "Item rows created": result.itemsCreated,
    "Item rows given a product name, pack or unit price": result.itemsFilled,
    "Item rows moved to a listed sub-category": result.subCategoryRemap.reduce((sum, { count }) => sum + count, 0),
    "Files hashed": result.filesHashed,
    "Duplicate uploads of another file (left unhashed)": result.duplicateFiles.length,
    "Files missing on disk": result.unreadableFiles,
  }
}
