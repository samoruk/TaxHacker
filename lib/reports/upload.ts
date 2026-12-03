import { stripNul } from "./decode"
import { capText, REPORT_TITLE_MAX_LENGTH } from "./html"

export const REPORT_MAX_BYTES = 20 * 1024 * 1024
export const REPORT_EXTENSIONS = [".html", ".htm"] as const
export const REPORT_ACCEPT = REPORT_EXTENSIONS.join(",")

export type ReportUploadCheck = { ok: true } | { ok: false; reason: string }

// the fixed parts stay case-sensitive, so only the exact shape reportFilePath builds (any hex case) passes
const REPORT_PATH =
  /^reports\/[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}(\.\d+)?\.html$/

export function checkReportUpload({ name, size }: { name: string; size: number }): ReportUploadCheck {
  const lower = name.trim().toLowerCase()
  if (!REPORT_EXTENSIONS.some((extension) => lower.endsWith(extension) && lower.length > extension.length)) {
    return { ok: false, reason: "Only .html and .htm files can be uploaded" }
  }
  if (!(size > 0)) return { ok: false, reason: "The file is empty" }
  if (size > REPORT_MAX_BYTES) return { ok: false, reason: "The file is larger than 20 MB" }
  return { ok: true }
}

export function reportFilePath(id: string, stamp?: number | string): string {
  return stamp === undefined ? `reports/${id}.html` : `reports/${id}.${stamp}.html`
}

export function isValidReportPath(value: unknown): value is string {
  return typeof value === "string" && REPORT_PATH.test(value)
}

export type UploadClass =
  | { kind: "store" }
  | { kind: "unchanged" }
  | { kind: "duplicate"; existingId: string }
  | { kind: "rejected"; reason: string }

export type ReplaceTarget = { id: string; fileOnDisk: boolean }

// replacing is set on replace, where the report's own bytes are "unchanged" only while its file is on disk; a missing
// file is stored again so the replace restores it
export function classifyUpload(
  check: ReportUploadCheck,
  owner: { id: string } | null,
  replacing?: ReplaceTarget
): UploadClass {
  if (!check.ok) return { kind: "rejected", reason: check.reason }
  if (!owner) return { kind: "store" }
  if (replacing && owner.id === replacing.id) return replacing.fileOnDisk ? { kind: "unchanged" } : { kind: "store" }
  return { kind: "duplicate", existingId: owner.id }
}

export type ReportUploadResult =
  | { name: string; status: "added"; id: string }
  | { name: string; status: "duplicate"; existingId: string }
  | { name: string; status: "rejected"; reason: string }

// a later copy of the same bytes in one batch shares the first copy's fate
export function batchDuplicateResult(name: string, first: ReportUploadResult): ReportUploadResult {
  if (first.status === "added") return { name, status: "duplicate", existingId: first.id }
  if (first.status === "duplicate") return { name, status: "duplicate", existingId: first.existingId }
  return { name, status: "rejected", reason: first.reason }
}

// a batch where nothing new was stored is a refusal, like the Files upload
export function reportUploadOutcome(results: ReportUploadResult[]): { success: boolean; error: string | null } {
  if (results.some((result) => result.status === "added")) return { success: true, error: null }
  if (!results.length) return { success: false, error: "No files to upload" }
  const reasons = results.map((result) => {
    if (result.status === "rejected") return `${result.name}: ${result.reason}`
    return `${result.name}: already in Reports`
  })
  return { success: false, error: reasons.join("; ") }
}

export function reportTitleInput(value: unknown): string | null {
  if (typeof value !== "string") return null
  const title = capText(stripNul(value).trim().replace(/\s+/g, " "), REPORT_TITLE_MAX_LENGTH).trim()
  return title || null
}

// the client checks files before sending them; a string is the name of a sent file awaiting the server's result
export function mergeUploadResults(
  local: (ReportUploadResult | string)[],
  server: ReportUploadResult[],
  fallback: string
): ReportUploadResult[] {
  let next = 0
  return local.map((entry) => {
    if (typeof entry !== "string") return entry
    return server[next++] ?? { name: entry, status: "rejected", reason: fallback }
  })
}
