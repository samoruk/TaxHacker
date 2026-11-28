import { z } from "zod"

const TIME_ZONE = "Pacific/Auckland"
const DAY_MS = 24 * 60 * 60 * 1000
const MAX_SHIFT_DAYS = 3660
export const MAX_BULK_IDS = 1000
export const TRANSACTION_TYPES = ["expense", "income", "pending", "other"] as const

type CalendarDate = { year: number; month: number; day: number }

function isRealDate({ year, month, day }: CalendarDate): boolean {
  const date = new Date(Date.UTC(year, month - 1, day))
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

function parseIsoDate(value: string): CalendarDate | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  if (!match) return null
  const [year, month, day] = match.slice(1).map(Number)
  const date = { year, month, day }
  return isRealDate(date) ? date : null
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

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

// stored as UTC midnight of the calendar day, the same instant the forms write for a "YYYY-MM-DD" value
function toStoredDate({ year, month, day }: CalendarDate): Date {
  return new Date(Date.UTC(year, month - 1, day))
}

export const datePatchSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("set"),
    date: z.string().refine((value) => parseIsoDate(value) !== null, { message: "Invalid date" }),
  }),
  z.object({
    mode: z.literal("shift"),
    days: z
      .number()
      .int()
      .refine((days) => days !== 0, { message: "Shift must not be zero" })
      .refine((days) => Math.abs(days) <= MAX_SHIFT_DAYS, { message: "Shift is too large" }),
  }),
  z.object({
    mode: z.literal("move"),
    year: z.number().int().min(1900).max(2100),
    month: z.number().int().min(1).max(12),
  }),
])

export type DatePatch = z.infer<typeof datePatchSchema>

export const bulkPatchSchema = z
  .object({
    date: datePatchSchema.optional(),
    categoryCode: z.string().trim().min(1).optional(),
    projectCode: z.string().trim().min(1).optional(),
    merchant: z.string().trim().min(1).max(128).optional(),
    type: z.enum(TRANSACTION_TYPES).optional(),
  })
  .strict()
  .refine((patch) => Object.values(patch).some((value) => value !== undefined), { message: "Nothing to change" })

export type BulkPatch = z.infer<typeof bulkPatchSchema>

export const bulkUpdateSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(MAX_BULK_IDS),
  patch: bulkPatchSchema,
})

export function applyDatePatch(date: Date | null, patch: DatePatch): Date | null {
  if (patch.mode === "set") {
    const target = parseIsoDate(patch.date)
    return target ? toStoredDate(target) : null
  }
  if (!date || isNaN(date.getTime())) return null

  const current = aucklandDate(date)
  if (patch.mode === "shift") return new Date(toStoredDate(current).getTime() + patch.days * DAY_MS)
  const day = Math.min(current.day, daysInMonth(patch.year, patch.month))
  return toStoredDate({ year: patch.year, month: patch.month, day })
}

export type BulkEditForm = {
  dateMode: "leave" | "set" | "shift" | "move"
  date: string
  days: string
  month: string
  categoryCode: string
  projectCode: string
  merchant: string
  type: string
}

const LEAVE_VALUES = ["", "-"]

function setOrLeave(value: string): string | undefined {
  const trimmed = value.trim()
  return LEAVE_VALUES.includes(trimmed) ? undefined : trimmed
}

function formDatePatch(form: BulkEditForm): Record<string, unknown> | undefined {
  if (form.dateMode === "set") return { mode: "set", date: form.date }
  if (form.dateMode === "shift") return { mode: "shift", days: form.days.trim() === "" ? NaN : Number(form.days) }
  if (form.dateMode === "move") {
    const match = /^(\d{4})-(\d{2})$/.exec(form.month)
    return { mode: "move", year: match ? Number(match[1]) : NaN, month: match ? Number(match[2]) : NaN }
  }
  return undefined
}

// unvalidated on purpose: the caller runs bulkPatchSchema so the dialog and the action report the same errors
export function buildBulkPatch(form: BulkEditForm): Record<string, unknown> {
  const patch: Record<string, unknown> = {
    date: formDatePatch(form),
    categoryCode: setOrLeave(form.categoryCode),
    projectCode: setOrLeave(form.projectCode),
    merchant: setOrLeave(form.merchant),
    type: setOrLeave(form.type),
  }
  return Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined))
}

export type BulkRowUpdate = {
  id: string
  data: { issuedAt?: Date; categoryCode?: string; projectCode?: string; merchant?: string; type?: string }
}

export function planBulkUpdate(
  rows: { id: string; issuedAt: Date | null }[],
  patch: BulkPatch
): { updates: BulkRowUpdate[]; skipped: number } {
  const { date, categoryCode, projectCode, merchant, type } = patch
  const setFields: BulkRowUpdate["data"] = {}
  if (categoryCode !== undefined) setFields.categoryCode = categoryCode
  if (projectCode !== undefined) setFields.projectCode = projectCode
  if (merchant !== undefined) setFields.merchant = merchant
  if (type !== undefined) setFields.type = type
  const updates: BulkRowUpdate[] = []
  let skipped = 0

  for (const row of rows) {
    const data: BulkRowUpdate["data"] = { ...setFields }
    if (date) {
      const issuedAt = applyDatePatch(row.issuedAt, date)
      if (issuedAt) data.issuedAt = issuedAt
      else skipped++
    }
    if (Object.keys(data).length) updates.push({ id: row.id, data })
  }

  return { updates, skipped }
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`

export function bulkUpdateSummary({
  updated,
  skipped,
  missing,
}: {
  updated: number
  skipped: number
  missing: number
}): string {
  const parts = [`Updated ${plural(updated, "transaction")}`]
  if (skipped) parts.push(`${skipped} without a date kept no date`)
  if (missing) parts.push(`${plural(missing, "transaction")} no longer found`)
  return parts.join("; ")
}
