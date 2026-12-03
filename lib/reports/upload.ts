export const REPORT_MAX_BYTES = 20 * 1024 * 1024
export const REPORT_EXTENSIONS = [".html", ".htm"] as const
export const REPORT_ACCEPT = REPORT_EXTENSIONS.join(",")

export type ReportUploadCheck = { ok: true } | { ok: false; reason: string }

const REPORT_PATH = /^reports\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(\.\d+)?\.html$/i

export function checkReportUpload({ name, size }: { name: string; size: number }): ReportUploadCheck {
  const lower = name.trim().toLowerCase()
  if (!REPORT_EXTENSIONS.some((extension) => lower.endsWith(extension) && lower.length > extension.length)) {
    return { ok: false, reason: "Only .html and .htm files can be uploaded" }
  }
  if (!(size > 0)) return { ok: false, reason: "The file is empty" }
  if (size > REPORT_MAX_BYTES) return { ok: false, reason: "The file is larger than 20 MB" }
  return { ok: true }
}

export function reportFilePath(id: string, stamp?: number): string {
  return stamp === undefined ? `reports/${id}.html` : `reports/${id}.${stamp}.html`
}

export function isValidReportPath(value: unknown): value is string {
  return typeof value === "string" && REPORT_PATH.test(value)
}
