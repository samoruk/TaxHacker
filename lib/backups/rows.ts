import { archivedDate } from "@/lib/items/backup-rows"

export type ArchivedFieldType = "int" | "date" | "json"
export type ArchivedFieldTypes = Record<string, ArchivedFieldType>

// the exporter writes every column as Prisma returns it, so only these non-text columns ever need converting
export const ARCHIVED_FIELD_TYPES = {
  categories: { createdAt: "date" },
  projects: { createdAt: "date" },
  fields: { options: "json" },
  files: { metadata: "json", analysis: "json", createdAt: "date" },
  // items is not a column but travels in the row; a JSON-encoded items string was always accepted, so it still is
  transactions: {
    total: "int",
    convertedTotal: "int",
    files: "json",
    extra: "json",
    items: "json",
    issuedAt: "date",
  },
  ai_usage: {
    createdAt: "date",
    inputTokens: "int",
    outputTokens: "int",
    cacheReadTokens: "int",
    cacheWriteTokens: "int",
    costMicroUsd: "int",
  },
} satisfies Record<string, ArchivedFieldTypes>

function isBlank(value: unknown): boolean {
  return value === undefined || value === null || value === "" || value === "null"
}

function archivedInt(value: unknown): number | null {
  const number = typeof value === "string" && value.trim() !== "" ? Number(value) : value
  return typeof number === "number" && Number.isFinite(number) ? Math.round(number) : null
}

function archivedJson(value: unknown): unknown {
  if (typeof value !== "string" || !(value.startsWith("{") || value.startsWith("["))) return value
  try {
    return JSON.parse(value)
  } catch {
    return value
  }
}

function typedValue(value: unknown, type: ArchivedFieldType): unknown {
  // a missing date or JSON value is left to the column default: Prisma stores a bare null as JSON null, not NULL
  if (isBlank(value)) return type === "int" ? null : undefined
  if (type === "int") return archivedInt(value)
  if (type === "date") return archivedDate(value)
  return archivedJson(value)
}

// text columns stay exactly as archived, so "00123", "2025", "null" or "[draft]" in a note is never retyped
export function preprocessRowData(
  row: Record<string, unknown>,
  types: ArchivedFieldTypes = {}
): Record<string, unknown> {
  const processedRow: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(row)) {
    processedRow[key] = Object.hasOwn(types, key) ? typedValue(value, types[key]) : value
  }
  return processedRow
}

// a transaction without a category or project has a null code, and connecting a null code throws
export function connectByCode(userId: string, code: unknown) {
  return typeof code === "string" && code !== "" ? { connect: { userId_code: { userId, code } } } : undefined
}

export type ModelRestoreResult = { inserted: number; failed: number; unreadable: boolean }

// the exporter writes "[]" for an empty table, so a blank entry is a damaged one, not an empty table
export function parseArchivedRecords(filename: string, content: string): unknown[] | null {
  if (content.trim() === "") {
    console.error(`${filename} is empty`)
    return null
  }
  let records: unknown
  try {
    records = JSON.parse(content)
  } catch (error) {
    console.error(`Error parsing ${filename}:`, error)
    return null
  }
  if (!Array.isArray(records)) {
    console.error(`${filename} does not hold a list of records`)
    return null
  }
  return records
}

export function modelRestoreCounters(filename: string, result: ModelRestoreResult): Record<string, number> {
  const counters: Record<string, number> = { [filename]: result.inserted }
  if (result.failed > 0) counters[`${filename} records not restored (see the server log)`] = result.failed
  if (result.unreadable) counters[`${filename} could not be read, nothing restored from it`] = 0
  return counters
}
