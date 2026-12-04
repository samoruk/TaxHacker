import { ProductSummary } from "@/lib/items/aggregate"
import { productKey } from "@/lib/items/parse"
import { compareKeep, DismissedPair, MergeSuggestion, pairId } from "@/lib/items/similar"

export const MERGE_AI_SUGGESTIONS_SETTING = "item_merge_ai_suggestions"

export const GROUPING_NAMES_LIMIT = 1000

export type ProductGroup = { canonical: string; members: string[] }

export type AISuggestions = { createdAt: string; tokensUsed: number; pairs: MergeSuggestion[] }

const TIME_ZONE = "Pacific/Auckland"

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

// most bought names win the cap, then alphabetical so near-identical names sit next to each other in the prompt
export function groupingNames(products: ProductSummary[], limit = GROUPING_NAMES_LIMIT): string[] {
  return [...products]
    .sort(compareKeep)
    .slice(0, limit)
    .map((product) => product.name)
    .sort((a, b) => a.localeCompare(b))
}

export function parseProductGroups(value: unknown): ProductGroup[] {
  if (!isPlainObject(value) || !Array.isArray(value.groups)) return []
  return value.groups.flatMap((group) => {
    if (!isPlainObject(group) || !Array.isArray(group.members)) return []
    const members = group.members.filter((member): member is string => typeof member === "string")
    return [{ canonical: typeof group.canonical === "string" ? group.canonical : "", members }]
  })
}

// each group becomes pairs of its most bought known name with every other known name; nothing is renamed here
export function aiGroupsToPairs(
  groups: ProductGroup[],
  products: ProductSummary[],
  dismissed: DismissedPair[] = [],
  existing: Pick<MergeSuggestion, "a" | "b">[] = []
): MergeSuggestion[] {
  const byKey = new Map(products.map((product) => [product.key, product]))
  const skip = new Set([...dismissed, ...existing.map(({ a, b }) => [a, b])].map(([a, b]) => pairId(a, b)))
  const pairs: MergeSuggestion[] = []
  for (const group of groups) {
    const members = new Map<string, ProductSummary>()
    for (const name of [group.canonical, ...group.members]) {
      const product = byKey.get(productKey(name))
      if (product) members.set(product.key, product)
    }
    if (members.size < 2) continue
    const [keep, ...others] = [...members.values()].sort(compareKeep)
    for (const other of others) {
      const id = pairId(keep.key, other.key)
      if (skip.has(id)) continue
      skip.add(id)
      pairs.push({ a: keep.key, b: other.key, score: 1, reason: "AI" })
    }
  }
  return pairs
}

export function parseAISuggestions(value: string | null | undefined): AISuggestions | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(value ?? "")
  } catch {
    return null
  }
  if (!isPlainObject(parsed) || typeof parsed.createdAt !== "string" || !Array.isArray(parsed.pairs)) return null
  if (Number.isNaN(new Date(parsed.createdAt).getTime())) return null
  const seen = new Set<string>()
  const pairs = parsed.pairs.flatMap((pair): MergeSuggestion[] => {
    if (!isPlainObject(pair)) return []
    const { a, b } = pair
    if (typeof a !== "string" || typeof b !== "string" || !a || !b || a === b) return []
    const id = pairId(a, b)
    if (seen.has(id)) return []
    seen.add(id)
    return [{ a, b, score: 1, reason: "AI" }]
  })
  const tokensUsed = typeof parsed.tokensUsed === "number" && parsed.tokensUsed > 0 ? parsed.tokensUsed : 0
  return { createdAt: parsed.createdAt, tokensUsed, pairs }
}

// stored AI pairs are re-filtered on every render: a pair dismissed or found by the rules since the run shows once
export function combineSuggestions(
  rules: MergeSuggestion[],
  ai: MergeSuggestion[],
  dismissed: DismissedPair[]
): MergeSuggestion[] {
  const skip = new Set([...dismissed, ...rules.map(({ a, b }) => [a, b])].map(([a, b]) => pairId(a, b)))
  return [...rules, ...ai.filter(({ a, b }) => !skip.has(pairId(a, b)))]
}

export function formatAIRun(run: Pick<AISuggestions, "createdAt" | "tokensUsed">): string {
  const date = new Intl.DateTimeFormat("en-NZ", {
    timeZone: TIME_ZONE,
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(run.createdAt))
  return `AI pass on ${date}, ${run.tokensUsed.toLocaleString("en-NZ")} tokens`
}
