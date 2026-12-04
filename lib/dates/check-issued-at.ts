import type { AnalysisOutput, UncertainField } from "@/ai/analyze"

export const DATE_ORDERS = ["DMY", "MDY", "YMD"] as const
export type DateOrder = (typeof DATE_ORDERS)[number]
export const DEFAULT_DATE_ORDER: DateOrder = "DMY"

export const DATE_ORDER_LABELS: Record<DateOrder, string> = {
  DMY: "day first (DD/MM/YYYY)",
  MDY: "month first (MM/DD/YYYY)",
  YMD: "year first (YYYY/MM/DD)",
}

const TIME_ZONE = "Pacific/Auckland"
const SWAP_WINDOW_DAYS = 60
const MAX_AGE_YEARS = 3
const DAY_MS = 24 * 60 * 60 * 1000

export function parseDateOrder(value: unknown): DateOrder {
  return DATE_ORDERS.find((order) => order === value) ?? DEFAULT_DATE_ORDER
}

type CalendarDate = { year: number; month: number; day: number }

function parseIsoDate(value: string): CalendarDate | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const [year, month, day] = match.slice(1).map(Number)
  return isRealDate(year, month, day) ? { year, month, day } : null
}

// Date.UTC rolls 2025-04-31 over to May 1, so the round trip is what rejects impossible dates
function isRealDate(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function dayNumber({ year, month, day }: CalendarDate): number {
  return Date.UTC(year, month - 1, day) / DAY_MS
}

function aucklandDate(instant: Date): CalendarDate {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant)
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return { year: part("year"), month: part("month"), day: part("day") }
}

function isFutureDayNumber(day: number, reference: CalendarDate): boolean {
  return day > dayNumber(reference) + 1
}

// 29 Feb minus 3 years rolls over to 1 Mar, close enough for a sanity flag
function isTooOldDayNumber(day: number, reference: CalendarDate): boolean {
  return day < dayNumber({ ...reference, year: reference.year - MAX_AGE_YEARS })
}

function isValidInstant(value: Date): boolean {
  return value instanceof Date && !Number.isNaN(value.getTime())
}

export function isFutureDay(issuedAt: Date, reference: Date): boolean {
  if (!isValidInstant(issuedAt) || !isValidInstant(reference)) return false
  return isFutureDayNumber(dayNumber(aucklandDate(issuedAt)), aucklandDate(reference))
}

export function isTooOld(issuedAt: Date, reference: Date): boolean {
  if (!isValidInstant(issuedAt) || !isValidInstant(reference)) return false
  return isTooOldDayNumber(dayNumber(aucklandDate(issuedAt)), aucklandDate(reference))
}

function isoString({ year, month, day }: CalendarDate): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}

export function checkIssuedAt(value: unknown, uploadedAt: Date, order: DateOrder): string[] {
  if (value === null || value === undefined) return []
  const raw = String(value).trim()
  if (!raw) return []

  const date = parseIsoDate(raw)
  if (!date) return [`not a real YYYY-MM-DD date: "${raw}"`]

  const upload = aucklandDate(uploadedAt)
  const uploadDay = dayNumber(upload)
  const day = dayNumber(date)
  const reasons: string[] = []

  const isFuture = isFutureDayNumber(day, upload)
  if (isFuture) reasons.push(`date ${raw} is after the upload date ${isoString(upload)}`)

  if (isTooOldDayNumber(day, upload))
    reasons.push(`date ${raw} is more than ${MAX_AGE_YEARS} years before the upload date`)

  const isImplausible = isFuture || day < uploadDay - SWAP_WINDOW_DAYS
  if (isImplausible && date.day <= 12 && date.day !== date.month) {
    const swapped = { year: date.year, month: date.day, day: date.month }
    const swappedDay = dayNumber(swapped)
    if (swappedDay >= uploadDay - SWAP_WINDOW_DAYS && swappedDay <= uploadDay + 1) {
      reasons.push(
        `day and month may be swapped: receipts read ${DATE_ORDER_LABELS[order]}, ${isoString(swapped)} fits the upload date`
      )
    }
  }

  return reasons
}

// the draft holds only a bare YYYY-MM-DD; a datetime or invalid value is emptied, its raw text lives in the flag
export function normalizeIssuedAt(value: unknown): unknown {
  if (value === null || value === undefined) return value
  const trimmed = typeof value === "string" ? value.trim() : ""
  return parseIsoDate(trimmed) ? trimmed : ""
}

// checks run on the raw model value so the reason quotes what the model returned
export function applyIssuedAtChecks(
  output: AnalysisOutput,
  { eligible, uploadedAt, order }: { eligible: boolean; uploadedAt: Date; order: DateOrder }
): AnalysisOutput {
  const result = { ...output }
  const raw = result.issuedAt
  if ("issuedAt" in result) result.issuedAt = normalizeIssuedAt(raw)
  if (!eligible) return result

  const reasons = checkIssuedAt(raw, uploadedAt, order)
  const existing = result._uncertain_fields
  if (reasons.length > 0 || (existing && existing.length > 0)) {
    result._uncertain_fields = mergeUncertain(existing, "issuedAt", reasons)
  }
  return result
}

const REASON_SEPARATOR = "; "

// the model can flag the same field more than once, so all its entries collapse into the first one
export function mergeUncertain(
  existing: UncertainField[] | undefined,
  field: string,
  reasons: string[]
): UncertainField[] {
  const list = existing ? [...existing] : []
  const index = list.findIndex((entry) => entry.field === field)
  if (index === -1) {
    return reasons.length > 0 ? [...list, { field, reason: unique(reasons).join(REASON_SEPARATOR) }] : list
  }

  const merged = unique([
    ...list.filter((entry) => entry.field === field).flatMap((entry) => entry.reason.split(REASON_SEPARATOR)),
    ...reasons,
  ])
  const collapsed = { field, reason: merged.join(REASON_SEPARATOR) }
  return list.flatMap((entry, i) => (i === index ? [collapsed] : entry.field === field ? [] : [entry]))
}

function unique(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))]
}
