import { stripNul } from "./decode"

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
const TAG_PLAIN = /[^=>]*/y
const VALUE_GAP = /[\t\n\f\r ]*/y
const UNQUOTED_VALUE = /[^\t\n\f\r >]*/y

// text is decoded in windows so a capped result stops reading early
const TEXT_WINDOW = 8192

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

function isReferenceChar(code: number): boolean {
  return (
    (code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || code === 0x23
  )
}

// a window never cuts a character reference: it ends before the "&", or past the reference when the window starts
// with it (leading zeros make one longer than any window); the walk back stays inside the window, the walk on is
// text this window then decodes, so the scan stays linear
function windowEnd(source: string, from: number, end: number): number {
  const to = Math.min(end, from + TEXT_WINDOW)
  if (to === end) return end
  const next = source.charCodeAt(to)
  if (!isReferenceChar(next) && next !== 0x3b) return to
  let amp = to - 1
  while (amp >= from && isReferenceChar(source.charCodeAt(amp))) amp--
  if (amp < from || source.charCodeAt(amp) !== 0x26) return to
  if (amp > from) return amp
  let past = to
  while (past < end && isReferenceChar(source.charCodeAt(past))) past++
  return past < end && source.charCodeAt(past) === 0x3b ? past + 1 : past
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
      const to = windowEnd(source, from, end)
      this.words(stripNul(decodeEntities(source.slice(from, to))))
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
  const gt = findTagEnd(html, match.index + match[0].length)
  return { start: match.index, end: gt === -1 ? html.length : gt + 1 }
}

// quotes open a value only right after "=", as in the HTML tokenizer, so data-label="a > b" does not end the tag
function findTagEnd(html: string, from: number): number {
  let pos = from
  for (;;) {
    TAG_PLAIN.lastIndex = pos
    TAG_PLAIN.exec(html)
    pos = TAG_PLAIN.lastIndex
    if (pos >= html.length) return -1
    if (html.charCodeAt(pos) === 0x3e) return pos
    VALUE_GAP.lastIndex = pos + 1
    VALUE_GAP.exec(html)
    pos = VALUE_GAP.lastIndex
    const quote = html[pos]
    if (quote === '"' || quote === "'") {
      const close = html.indexOf(quote, pos + 1)
      if (close === -1) return -1
      pos = close + 1
    } else {
      UNQUOTED_VALUE.lastIndex = pos
      UNQUOTED_VALUE.exec(html)
      pos = UNQUOTED_VALUE.lastIndex
    }
  }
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

    const closing = html.charCodeAt(lt + 1) === 0x2f
    TAG_NAME.lastIndex = lt + (closing ? 2 : 1)
    const nameMatch = TAG_NAME.exec(html)
    const name = nameMatch?.[0].toLowerCase() ?? ""
    // doctype, bogus comments and other non-element markup end at the first ">" whatever the quotes
    const gt = nameMatch ? findTagEnd(html, TAG_NAME.lastIndex) : html.indexOf(">", lt + 1)
    // an unterminated tag runs to the end of the input, as in the HTML parser
    if (gt === -1) return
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
  const name = collapseWhitespace(stripNul(filename))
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
