const TIME_ZONE = "Pacific/Auckland"
const DAY_MS = 24 * 60 * 60 * 1000
const MAX_TOTAL_DIFF_CENTS = 1
const MAX_DAY_DIFF = 1
export const EXACT_SCORE = 100
export const MAX_DUPLICATE_MATCHES = 5
// a stored instant may sit anywhere in its Auckland day, so the DB window is wider than the ±1 calendar-day rule
export const CANDIDATE_WINDOW_MS = 3 * DAY_MS

// words that say nothing about which store it is; "The Warehouse" and "The Coffee Club" must not overlap on "the"
const MERCHANT_STOP_WORDS = new Set(["the", "and", "ltd", "limited", "nz", "co", "inc", "llc", "pty"])

export type DuplicateDraft = {
  merchant?: string | null
  total?: number | null
  currencyCode?: string | null
  issuedAt?: Date | null
}

export type DuplicateRow = DuplicateDraft & { id: string }

export type RankedCandidate<T extends DuplicateRow> = { row: T; score: number; exact: boolean }

export type DuplicateSummary = {
  id: string | null
  merchant: string | null
  issuedAt: string | null
  total: number | null
  currencyCode: string | null
  itemsCount: number
  exact: boolean
}

export type DuplicateCheck = { draft: DuplicateSummary; matches: DuplicateSummary[] }

export function normalizeMerchant(name: string | null | undefined): string {
  if (!name) return ""
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter((token) => token && !MERCHANT_STOP_WORDS.has(token))
    .join(" ")
}

function leadingTokens(name: string): string[] {
  return name ? name.split(" ").slice(0, 2) : []
}

function merchantsOverlap(a: string, b: string): boolean {
  const tokens = new Set(leadingTokens(a))
  return leadingTokens(b).some((token) => tokens.has(token))
}

function sameCurrency(a: string | null | undefined, b: string | null | undefined): boolean {
  return (a ?? "").trim().toUpperCase() === (b ?? "").trim().toUpperCase()
}

export function aucklandDay(instant: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant)
  const part = (type: string) => parts.find((p) => p.type === type)?.value
  return `${part("year")}-${part("month")}-${part("day")}`
}

function dayDiff(a: Date, b: Date): number {
  return Math.abs(Date.parse(`${aucklandDay(a)}T00:00:00Z`) - Date.parse(`${aucklandDay(b)}T00:00:00Z`)) / DAY_MS
}

function isValidDate(value: Date | null | undefined): value is Date {
  return value instanceof Date && !isNaN(value.getTime())
}

function isAmount(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

export function isExactDuplicate(draft: DuplicateDraft, existing: DuplicateDraft): boolean {
  const merchant = normalizeMerchant(draft.merchant)
  if (!merchant || merchant !== normalizeMerchant(existing.merchant)) return false
  if (!isAmount(draft.total) || draft.total !== existing.total) return false
  if (!isValidDate(draft.issuedAt) || !isValidDate(existing.issuedAt)) return false
  return (
    aucklandDay(draft.issuedAt) === aucklandDay(existing.issuedAt) &&
    sameCurrency(draft.currencyCode, existing.currencyCode)
  )
}

export function duplicateScore(draft: DuplicateDraft, existing: DuplicateDraft): number {
  if (isExactDuplicate(draft, existing)) return EXACT_SCORE
  if (!sameCurrency(draft.currencyCode, existing.currencyCode)) return 0
  if (!isAmount(draft.total) || !isAmount(existing.total)) return 0
  if (!isValidDate(draft.issuedAt) || !isValidDate(existing.issuedAt)) return 0

  const totalDiff = Math.abs(draft.total - existing.total)
  const days = dayDiff(draft.issuedAt, existing.issuedAt)
  if (totalDiff > MAX_TOTAL_DIFF_CENTS || days > MAX_DAY_DIFF) return 0

  const draftMerchant = normalizeMerchant(draft.merchant)
  const existingMerchant = normalizeMerchant(existing.merchant)
  const eitherEmpty = !draftMerchant || !existingMerchant
  if (!eitherEmpty && !merchantsOverlap(draftMerchant, existingMerchant)) return 0

  let score = 50
  if (totalDiff === 0) score += 20
  if (days === 0) score += 20
  if (!eitherEmpty) score += draftMerchant === existingMerchant ? 9 : 5
  return score
}

export function rankCandidates<T extends DuplicateRow>(
  draft: DuplicateDraft,
  rows: T[],
  excludeId?: string | null
): RankedCandidate<T>[] {
  const ranked = rows
    .filter((row) => row.id !== excludeId)
    .map((row) => {
      const score = duplicateScore(draft, row)
      return { row, score, exact: score === EXACT_SCORE }
    })
    .filter((candidate) => candidate.score > 0)

  const distance = (row: T) =>
    isValidDate(draft.issuedAt) && isValidDate(row.issuedAt) ? dayDiff(draft.issuedAt, row.issuedAt) : Infinity
  return ranked.sort(
    (a, b) => b.score - a.score || distance(a.row) - distance(b.row) || a.row.id.localeCompare(b.row.id)
  )
}

export function buildDuplicateCheck<T extends DuplicateRow & { itemsCount: number }>(
  draft: DuplicateDraft,
  draftItemsCount: number,
  rows: T[],
  excludeId?: string | null
): DuplicateCheck | null {
  const matches = rankCandidates(draft, rows, excludeId).slice(0, MAX_DUPLICATE_MATCHES)
  if (!matches.length) return null
  return {
    draft: toDuplicateSummary(draft, draftItemsCount),
    matches: matches.map(({ row, exact }) => toDuplicateSummary(row, row.itemsCount, exact)),
  }
}

export function toDuplicateSummary(
  row: DuplicateDraft & { id?: string | null },
  itemsCount: number,
  exact = false
): DuplicateSummary {
  return {
    id: row.id ?? null,
    merchant: row.merchant?.trim() || null,
    issuedAt: isValidDate(row.issuedAt) ? aucklandDay(row.issuedAt) : null,
    total: isAmount(row.total) ? row.total : null,
    currencyCode: row.currencyCode?.trim() || null,
    itemsCount,
    exact,
  }
}
