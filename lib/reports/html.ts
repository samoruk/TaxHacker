export const REPORT_TITLE_MAX_LENGTH = 200
export const REPORT_SEARCH_TEXT_MAX_LENGTH = 200_000

// a Map, so "&constructor;" and other Object.prototype keys stay literal
const NAMED_ENTITIES = new Map<string, string>(
  Object.entries({
    amp: "&",
    lt: "<",
    gt: ">",
    quot: '"',
    apos: "'",
    nbsp: " ",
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
  })
)

type ClosableElement = "script" | "style" | "noscript" | "title"

const RAW_TEXT_ELEMENTS = new Set<string>(["script", "style", "noscript"])

const CLOSE_TAGS: Record<ClosableElement, RegExp> = {
  script: /<\/script(?=[\s/>]|$)/gi,
  style: /<\/style(?=[\s/>]|$)/gi,
  noscript: /<\/noscript(?=[\s/>]|$)/gi,
  title: /<\/title(?=[\s/>]|$)/gi,
}

const TAG_NAME = /[a-z][^\s/>]*/iy

// text is decoded in windows so a capped result stops reading early; the lookback keeps an entity in one window
const TEXT_WINDOW = 8192
const ENTITY_LOOKBACK = 64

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
    return NAMED_ENTITIES.get(body.toLowerCase()) ?? entity
  })
}

function collapseWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim()
}

// never ends on half of a surrogate pair
export function capText(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const last = cut.charCodeAt(cut.length - 1)
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut
}

class TextSink {
  private readonly parts: string[] = []
  private length = 0
  private pendingSpace = false

  constructor(private readonly max: number) {}

  get full(): boolean {
    return this.length >= this.max
  }

  space(): void {
    this.pendingSpace = true
  }

  append(source: string, start: number, end: number): void {
    let from = start
    while (from < end && !this.full) {
      let to = Math.min(end, from + TEXT_WINDOW)
      if (to < end) {
        const tailStart = Math.max(from + 1, to - ENTITY_LOOKBACK)
        const tail = source.slice(tailStart, to)
        const amp = tail.lastIndexOf("&")
        if (amp !== -1 && !tail.includes(";", amp)) to = tailStart + amp
      }
      this.words(decodeEntities(source.slice(from, to)))
      from = to
    }
  }

  value(): string {
    return capText(this.parts.join(""), this.max)
  }

  private words(text: string): void {
    const words = text.split(/\s+/)
    for (let i = 0; i < words.length && !this.full; i++) {
      if (i > 0) this.pendingSpace = true
      const word = words[i]
      if (!word) continue
      if (this.pendingSpace && this.length > 0) {
        this.parts.push(" ")
        this.length++
      }
      this.parts.push(word)
      this.length += word.length
      this.pendingSpace = false
    }
  }
}

function findCloseTag(html: string, name: ClosableElement, from: number): { start: number; end: number } | null {
  const pattern = CLOSE_TAGS[name]
  pattern.lastIndex = from
  const match = pattern.exec(html)
  if (!match) return null
  const gt = html.indexOf(">", match.index + match[0].length)
  return { start: match.index, end: gt === -1 ? html.length : gt + 1 }
}

function isTagStart(html: string, lt: number): boolean {
  let code = html.charCodeAt(lt + 1)
  if (code === 0x2f) code = html.charCodeAt(lt + 2)
  return (code >= 0x61 && code <= 0x7a) || (code >= 0x41 && code <= 0x5a) || code === 0x21 || code === 0x3f
}

type ScanHandlers = {
  text: (start: number, end: number) => boolean
  element: (name: string, closing: boolean, end: number) => boolean
}

// forward-only: every index search starts at the current position, so malformed markup stays linear
function scanHtml(html: string, handlers: ScanHandlers): void {
  let pos = 0
  let search = 0
  let templateDepth = 0
  while (pos < html.length) {
    const lt = html.indexOf("<", search)
    if (lt === -1) {
      if (templateDepth === 0) handlers.text(pos, html.length)
      return
    }
    if (!isTagStart(html, lt)) {
      search = lt + 1
      continue
    }
    if (lt > pos && templateDepth === 0 && !handlers.text(pos, lt)) return

    if (html.startsWith("<!--", lt)) {
      const close = html.indexOf("-->", lt + 4)
      if (close === -1) return
      pos = search = close + 3
      continue
    }

    // an unterminated tag runs to the end of the input, as in the HTML parser
    const gt = html.indexOf(">", lt + 1)
    if (gt === -1) return
    const closing = html.charCodeAt(lt + 1) === 0x2f
    TAG_NAME.lastIndex = lt + (closing ? 2 : 1)
    const name = TAG_NAME.exec(html)?.[0].toLowerCase() ?? ""
    pos = search = gt + 1

    if (name === "template") {
      templateDepth = closing ? Math.max(0, templateDepth - 1) : templateDepth + 1
      continue
    }
    if (!closing && RAW_TEXT_ELEMENTS.has(name)) {
      const close = findCloseTag(html, name as ClosableElement, pos)
      if (!close) return
      pos = search = close.end
      continue
    }
    if (templateDepth === 0 && !handlers.element(name, closing, pos)) return
  }
}

function titleFromFilename(filename: string): string {
  const name = collapseWhitespace(filename)
  const withoutExtension = name.replace(/\.[^.]*$/, "").trim()
  return withoutExtension || name || "Untitled report"
}

export function extractTitle(html: string, filename: string): string {
  const sink = new TextSink(REPORT_TITLE_MAX_LENGTH)
  scanHtml(html, {
    text: () => true,
    element: (name, closing, end) => {
      if (closing || name !== "title") return true
      const close = findCloseTag(html, "title", end)
      sink.append(html, end, close ? close.start : html.length)
      return false
    },
  })
  return capText(sink.value() || titleFromFilename(filename), REPORT_TITLE_MAX_LENGTH)
}

export function extractSearchText(html: string): string {
  const sink = new TextSink(REPORT_SEARCH_TEXT_MAX_LENGTH)
  scanHtml(html, {
    // text runs are always separated by markup, which counts as a space
    text: (start, end) => {
      sink.space()
      sink.append(html, start, end)
      return !sink.full
    },
    element: () => !sink.full,
  })
  return sink.value()
}
