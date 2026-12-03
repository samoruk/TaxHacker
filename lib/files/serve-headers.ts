import { contentDisposition, REPORT_SANDBOX } from "@/lib/reports/headers"

const FALLBACK_FILENAME = "file"
const FALLBACK_TYPE = "application/octet-stream"

// only what the preview generator emits after decoding; its decoder-failure fallback serves raw bytes as image/unknown
const INERT_PREVIEW_TYPES = new Set(["image/webp", "image/png", "image/jpeg", "application/pdf"])

export function isInertPreviewType(contentType: string): boolean {
  const type = String(contentType ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase()
  return INERT_PREVIEW_TYPES.has(type)
}

function servedType(contentType: string): string {
  return String(contentType ?? "").trim() || FALLBACK_TYPE
}

// an uploaded file that could run script is shown like a report: opaque origin, never the app's
function sandboxHeaders(): Record<string, string> {
  return { "Content-Security-Policy": `sandbox ${REPORT_SANDBOX}`, "Referrer-Policy": "no-referrer" }
}

export function filePreviewHeaders(contentType: string, filename: string): Record<string, string> {
  return {
    "Content-Type": servedType(contentType),
    "Content-Disposition": contentDisposition("inline", filename, FALLBACK_FILENAME),
    "X-Content-Type-Options": "nosniff",
    ...(isInertPreviewType(contentType) ? {} : sandboxHeaders()),
  }
}

export function fileDownloadHeaders(contentType: string, filename: string): Record<string, string> {
  return {
    "Content-Type": servedType(contentType),
    "Content-Disposition": contentDisposition("attachment", filename, FALLBACK_FILENAME),
    "X-Content-Type-Options": "nosniff",
    ...sandboxHeaders(),
  }
}
