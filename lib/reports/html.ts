export const REPORT_TITLE_MAX_LENGTH = 200
export const REPORT_SEARCH_TEXT_MAX_LENGTH = 200_000

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  laquo: "«",
  raquo: "»",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  bull: "•",
  middot: "·",
  copy: "©",
  reg: "®",
  trade: "™",
  deg: "°",
  times: "×",
  divide: "÷",
  plusmn: "±",
  euro: "€",
  pound: "£",
  yen: "¥",
  cent: "¢",
  sect: "§",
  para: "¶",
  shy: "",
}

function codePointText(codePoint: number): string | null {
  if (!Number.isInteger(codePoint) || codePoint <= 0 || codePoint > 0x10ffff) return null
  if (codePoint >= 0xd800 && codePoint <= 0xdfff) return null
  return String.fromCodePoint(codePoint)
}

// single pass, so "&amp;lt;" stays "&lt;" instead of becoming "<"
export function decodeEntities(text: string): string {
  return text.replace(/&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/gi, (entity, body: string) => {
    if (body[0] === "#") {
      const hex = body[1] === "x" || body[1] === "X"
      const decoded = codePointText(parseInt(body.slice(hex ? 2 : 1), hex ? 16 : 10))
      return decoded ?? entity
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? entity
  })
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim()
}

// never ends on half of a surrogate pair
function cap(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const last = cut.charCodeAt(cut.length - 1)
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut
}

function titleFromFilename(filename: string): string {
  const name = collapseWhitespace(filename)
  const withoutExtension = name.replace(/\.[^.]*$/, "").trim()
  return withoutExtension || name || "Untitled report"
}

export function extractTitle(html: string, filename: string): string {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html)
  const title = match ? collapseWhitespace(decodeEntities(match[1])) : ""
  return cap(title || titleFromFilename(filename), REPORT_TITLE_MAX_LENGTH)
}

export function extractSearchText(html: string): string {
  const text = html
    .replace(/<!--[\s\S]*?(?:-->|$)/g, " ")
    .replace(/<(script|style|noscript|template)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, " ")
    .replace(/<\/?[a-z!?][^>]*>/gi, " ")
  return cap(collapseWhitespace(decodeEntities(text)), REPORT_SEARCH_TEXT_MAX_LENGTH)
}
