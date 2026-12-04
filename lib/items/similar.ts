import { ProductPack, ProductSummary } from "@/lib/items/aggregate"
import { formatPack, productKey } from "@/lib/items/parse"

export type MergeReason = "similar" | "contains" | "AI"

export type MergeSuggestion = { a: string; b: string; score: number; reason: MergeReason }

export type DismissedPair = [string, string]

export type MergeSide = { key: string; name: string; pack: string | null; stores: string[]; timesBought: number }

export type MergeSuggestionView = { id: string; a: MergeSide; b: MergeSide; score: number; reason: MergeReason }

export const MERGE_DISMISSED_SETTING = "item_merge_dismissed"

const MIN_JACCARD = 0.6
const MAX_PAIRS_PER_KEY = 5

const STOP_WORDS = new Set(["a", "an", "and", "the", "of", "with", "in", "for", "per", "or", "&", "nz"])
const PACK_WORDS = new Set([
  "x",
  "g",
  "gm",
  "gms",
  "gr",
  "kg",
  "kgs",
  "ml",
  "mls",
  "l",
  "lt",
  "ltr",
  "ltrs",
  "litre",
  "litres",
  "liter",
  "liters",
  "pk",
  "pkt",
  "pack",
  "ea",
  "each",
  "dozen",
  "doz",
])
// "500g", "2l", "6x330ml", "12pk", "12s" and bare numbers describe the pack, not the product
const PACK_TOKEN =
  /^\d+(?:\.\d+)?(?:x\d+(?:\.\d+)?)?(?:g|gm|gms|gr|kg|kgs|ml|mls|l|lt|ltr|ltrs|litres?|liters?|pk|pkt|pack|s|x|ea)?$/

export function nameTokens(name: string): Set<string> {
  const tokens = productKey(name)
    .split(/[^\p{L}\p{N}.]+/u)
    .map((token) => token.replace(/^\.+|\.+$/g, ""))
    .filter((token) => token && !STOP_WORDS.has(token) && !PACK_WORDS.has(token) && !PACK_TOKEN.test(token))
  return new Set(tokens)
}

function jaccard(a: Set<string>, b: Set<string>): number {
  let shared = 0
  for (const token of a) if (b.has(token)) shared++
  return shared / (a.size + b.size - shared)
}

function contains(outer: Set<string>, inner: Set<string>): boolean {
  return inner.size > 0 && inner.size <= outer.size && [...inner].every((token) => outer.has(token))
}

function packsCompatible(a: ProductPack | null, b: ProductPack | null): boolean {
  if (!a || !b) return true
  if (a.packUnit !== b.packUnit) return false
  return a.packSize === null || b.packSize === null || a.packSize === b.packSize
}

function time(date: Date | null): number {
  return date instanceof Date && !Number.isNaN(date.getTime()) ? date.getTime() : Number.NEGATIVE_INFINITY
}

// the kept name sorts first: bought more often, then more recently
export function compareKeep(x: ProductSummary, y: ProductSummary): number {
  return y.timesBought - x.timesBought || time(y.lastBought) - time(x.lastBought) || x.key.localeCompare(y.key)
}

function keepFirst(x: ProductSummary, y: ProductSummary): [ProductSummary, ProductSummary] {
  return compareKeep(x, y) <= 0 ? [x, y] : [y, x]
}

// keys can contain "|", so the pair identity is the JSON of the sorted tuple
export function pairId(a: string, b: string): string {
  return JSON.stringify(a < b ? [a, b] : [b, a])
}

export function suggestMerges(products: ProductSummary[], dismissed: DismissedPair[] = []): MergeSuggestion[] {
  const skip = new Set(dismissed.map(([a, b]) => pairId(a, b)))
  const tokenized = products
    .map((product) => ({ product, tokens: nameTokens(product.name) }))
    .filter(({ tokens }) => tokens.size > 0)

  const candidates: { pair: MergeSuggestion; bought: number }[] = []
  for (let i = 0; i < tokenized.length; i++) {
    for (let j = i + 1; j < tokenized.length; j++) {
      const x = tokenized[i]
      const y = tokenized[j]
      if (x.product.key === y.product.key) continue
      if (x.product.subCategory && y.product.subCategory && x.product.subCategory !== y.product.subCategory) continue
      if (!packsCompatible(x.product.pack, y.product.pack)) continue
      const score = jaccard(x.tokens, y.tokens)
      const reason: MergeReason | null =
        score >= MIN_JACCARD
          ? "similar"
          : contains(x.tokens, y.tokens) || contains(y.tokens, x.tokens)
            ? "contains"
            : null
      if (!reason || skip.has(pairId(x.product.key, y.product.key))) continue
      const [keep, other] = keepFirst(x.product, y.product)
      candidates.push({
        pair: { a: keep.key, b: other.key, score: Math.round(score * 100) / 100, reason },
        bought: keep.timesBought + other.timesBought,
      })
    }
  }

  candidates.sort(
    (p, q) =>
      q.pair.score - p.pair.score ||
      q.bought - p.bought ||
      p.pair.a.localeCompare(q.pair.a) ||
      p.pair.b.localeCompare(q.pair.b)
  )
  const used = new Map<string, number>()
  const result: MergeSuggestion[] = []
  for (const { pair } of candidates) {
    if ((used.get(pair.a) ?? 0) >= MAX_PAIRS_PER_KEY || (used.get(pair.b) ?? 0) >= MAX_PAIRS_PER_KEY) continue
    used.set(pair.a, (used.get(pair.a) ?? 0) + 1)
    used.set(pair.b, (used.get(pair.b) ?? 0) + 1)
    result.push(pair)
  }
  return result
}

export function parseDismissed(value: string | null | undefined): DismissedPair[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(value ?? "")
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []
  const seen = new Set<string>()
  const pairs: DismissedPair[] = []
  for (const entry of parsed) {
    if (!Array.isArray(entry) || entry.length !== 2) continue
    const [x, y] = entry
    if (typeof x !== "string" || typeof y !== "string" || !x || !y || x === y) continue
    const id = pairId(x, y)
    if (seen.has(id)) continue
    seen.add(id)
    pairs.push(x < y ? [x, y] : [y, x])
  }
  return pairs
}

export function addDismissed(value: string | null | undefined, a: string, b: string): string {
  const pairs = parseDismissed(value)
  if (a && b && a !== b && !pairs.some(([x, y]) => pairId(x, y) === pairId(a, b))) {
    pairs.push(a < b ? [a, b] : [b, a])
  }
  return JSON.stringify(pairs)
}

function mergeSide(product: ProductSummary): MergeSide {
  return {
    key: product.key,
    name: product.name,
    pack: product.pack ? formatPack(product.pack.packSize, product.pack.packUnit) : null,
    stores: [...new Set(product.stores.map((store) => store.merchant).filter(Boolean))],
    timesBought: product.timesBought,
  }
}

export function describeSuggestions(products: ProductSummary[], suggestions: MergeSuggestion[]): MergeSuggestionView[] {
  const byKey = new Map(products.map((product) => [product.key, product]))
  return suggestions.flatMap(({ a, b, score, reason }) => {
    const keep = byKey.get(a)
    const other = byKey.get(b)
    return keep && other ? [{ id: pairId(a, b), a: mergeSide(keep), b: mergeSide(other), score, reason }] : []
  })
}
