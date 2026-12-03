import { archivedDate } from "@/lib/items/backup-rows"
import { stripNul } from "./decode"
import { extractTitle } from "./html"
import { isReportId } from "./query"
import { placeholderReportHash } from "./restore"
import { normalizeTags } from "./tags"
import { isValidReportPath, reportTitleInput } from "./upload"

export type StoredReport = {
  id: string
  title: string
  filename: string
  path: string
  size: number
  contentHash: string
  tags: string[]
  createdAt: Date | string
  updatedAt: Date | string
}

export type RestoredReport = {
  id: string
  title: string
  filename: string
  path: string | null
  size: number
  contentHash: string
  tags: string[]
  searchText: string
  createdAt?: Date
  updatedAt?: Date
}

const FALLBACK_FILENAME = "report.html"

// searchText stays out of the archive: it is rebuilt from the restored file
export function reportToBackupRow(row: StoredReport): StoredReport {
  return {
    id: row.id,
    title: row.title,
    filename: row.filename,
    path: row.path,
    size: row.size,
    contentHash: row.contentHash,
    tags: row.tags,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }
}

// the row arrives as archived JSON, so text stays text ("00123", "null"); other types come from hand-edited archives
function text(value: unknown): string | null {
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean") return String(value)
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString()
  if (value && typeof value === "object") return JSON.stringify(value)
  return null
}

function tagsFrom(value: unknown): string[] {
  if (Array.isArray(value)) return normalizeTags(value.map((tag) => text(tag) ?? ""))
  const single = text(value)
  return single === null ? [] : normalizeTags(single)
}

// a row may only point at its own file, so a crafted archive cannot overwrite another report's file
function ownPath(value: unknown, id: string): string | null {
  const candidate = text(value)?.replace(/\\/g, "/")
  if (!isValidReportPath(candidate)) return null
  return candidate.toLowerCase().startsWith(`reports/${id.toLowerCase()}.`) ? candidate : null
}

function sizeFrom(value: unknown): number {
  const size = typeof value === "string" && value.trim() ? Number(value) : value
  return typeof size === "number" && Number.isFinite(size) && size > 0 ? Math.round(size) : 0
}

// null means the row cannot be restored (no usable id); a null path is replaced by the caller
export function reportFromBackupRow(json: Record<string, unknown>): RestoredReport | null {
  const id = text(json.id)
  if (!isReportId(id)) return null
  const filename = stripNul(text(json.filename) ?? "").trim() || FALLBACK_FILENAME
  return {
    id,
    title: reportTitleInput(text(json.title)) ?? extractTitle("", filename),
    filename,
    path: ownPath(json.path, id),
    size: sizeFrom(json.size),
    // the archived hash is dropped: only the restore, from the bytes it actually wrote, sets the real one
    contentHash: placeholderReportHash(id),
    tags: tagsFrom(json.tags),
    searchText: "",
    createdAt: archivedDate(json.createdAt),
    updatedAt: archivedDate(json.updatedAt),
  }
}
