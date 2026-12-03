export const REPORT_EXCERPT_LENGTH = 160

// cuts closer than this to a space move to it, so the excerpt does not start or end mid-word
const WORD_SNAP = 20

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

export function searchExcerpt(text: string, query: string, length = REPORT_EXCERPT_LENGTH): string | null {
  const needle = query.trim().replace(/\s+/g, " ")
  if (!needle || !text) return null
  // a regex instead of toLowerCase().indexOf keeps the offset right where lowercasing changes a string's length
  const match = new RegExp(escapeRegExp(needle), "iu").exec(text)
  if (!match) return null

  const matchStart = match.index
  const matchEnd = matchStart + match[0].length
  let start = Math.max(0, matchStart - Math.floor(Math.max(0, length - match[0].length) / 2))
  let end = Math.min(text.length, Math.max(matchEnd, start + length))
  if (end === text.length) start = Math.max(0, Math.min(start, end - length))

  if (start > 0) {
    const space = text.indexOf(" ", start)
    if (space !== -1 && space < matchStart && space - start <= WORD_SNAP) start = space + 1
  }
  if (end < text.length) {
    const space = text.lastIndexOf(" ", end)
    if (space >= matchEnd && end - space <= WORD_SNAP) end = space
  }
  // a cut inside a surrogate pair widens by one, so an emoji at either end stays whole
  if (start > 0 && isLowSurrogate(text.charCodeAt(start))) start--
  if (end < text.length && isLowSurrogate(text.charCodeAt(end))) end++

  const body = text.slice(start, end).trim()
  return `${start > 0 ? "…" : ""}${body}${end < text.length ? "…" : ""}`
}
