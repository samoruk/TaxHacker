import { contentDisposition, REPORT_SANDBOX } from "@/lib/reports/headers"

const FALLBACK_FILENAME = "file"
const FALLBACK_TYPE = "application/octet-stream"

// raster images and PDFs cannot run script when opened on their own; SVG and other XML images can
export function isInertPreviewType(contentType: string): boolean {
  const type = String(contentType ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase()
  if (type === "application/pdf") return true
  return type.startsWith("image/") && !type.includes("svg") && !type.includes("xml")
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
