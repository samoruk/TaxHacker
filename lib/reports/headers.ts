// never allow-same-origin: the report must run in an opaque origin, also when opened in its own tab
export const REPORT_SANDBOX = "allow-scripts allow-popups allow-forms allow-modals allow-downloads"

const FALLBACK_FILENAME = "report.html"

function baseHeaders(): Record<string, string> {
  return {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": `sandbox ${REPORT_SANDBOX}`,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "private, no-store",
  }
}

export function reportViewHeaders(): Record<string, string> {
  return baseHeaders()
}

function cleanFilename(filename: string): string {
  return filename.replace(/[\u0000-\u001f\u007f-\u009f"\\]/g, "").trim()
}

function asciiFilename(filename: string): string {
  const ascii = filename
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]+/g, "_")
    .trim()
  return ascii || FALLBACK_FILENAME
}

// attr-char of RFC 5987 excludes ' ( ) * which encodeURIComponent leaves as they are
function encodeRfc5987(value: string): string {
  return encodeURIComponent(value).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
}

export function reportDownloadHeaders(filename: string): Record<string, string> {
  const name = cleanFilename(String(filename ?? "")) || FALLBACK_FILENAME
  return {
    ...baseHeaders(),
    "Content-Disposition": `attachment; filename="${asciiFilename(name)}"; filename*=UTF-8''${encodeRfc5987(name)}`,
  }
}
