// never allow-same-origin: the report must run in an opaque origin, also when opened in its own tab
export const REPORT_SANDBOX = "allow-scripts allow-popups allow-forms allow-modals allow-downloads"

export const REPORT_FILENAME_MAX_CHARS = 100

const FALLBACK_FILENAME = "report.html"
const EXTENSION_MAX_CHARS = 10

function baseHeaders(charset: string): Record<string, string> {
  return {
    "Content-Type": `text/html; charset=${charset}`,
    "Content-Security-Policy": `sandbox ${REPORT_SANDBOX}`,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "private, no-store",
  }
}

// the stored bytes are served unchanged, so the charset is the one their BOM names (see reportEncoding)
export function reportViewHeaders(charset: string): Record<string, string> {
  return baseHeaders(charset)
}

function cleanFilename(filename: string): string {
  return filename.replace(/[\u0000-\u001f\u007f-\u009f"\\]/g, "").trim()
}

// cut by code points, so a surrogate pair is never split and the UTF-8 form stays valid
function boundFilename(name: string): string {
  const chars = Array.from(name)
  if (chars.length <= REPORT_FILENAME_MAX_CHARS) return name
  const dot = name.lastIndexOf(".")
  const extension = dot > 0 ? Array.from(name.slice(dot)) : []
  const kept = extension.length > 1 && extension.length <= EXTENSION_MAX_CHARS ? extension : []
  return (
    chars
      .slice(0, REPORT_FILENAME_MAX_CHARS - kept.length)
      .join("")
      .trimEnd() + kept.join("")
  )
}

function asciiFilename(filename: string, fallback: string): string {
  const ascii = filename
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]+/g, "_")
    // NFKD turns fullwidth quotes and backslashes into ASCII ones, so they are stripped only after it
    .replace(/["\\]/g, "")
    // some browsers percent-decode the plain filename parameter
    .replace(/%(?=[0-9a-fA-F]{2})/g, "_")
    .trim()
  return boundFilename(ascii) || fallback
}

// attr-char of RFC 5987 excludes ' ( ) * which encodeURIComponent leaves as they are
function encodeRfc5987(value: string): string {
  return encodeURIComponent(value).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
}

export function contentDisposition(
  type: "inline" | "attachment",
  filename: string,
  fallback: string = FALLBACK_FILENAME
): string {
  const name = boundFilename(cleanFilename(String(filename ?? ""))) || fallback
  return `${type}; filename="${asciiFilename(name, fallback)}"; filename*=UTF-8''${encodeRfc5987(name)}`
}

export function reportDownloadHeaders(filename: string, charset: string): Record<string, string> {
  return { ...baseHeaders(charset), "Content-Disposition": contentDisposition("attachment", filename) }
}
