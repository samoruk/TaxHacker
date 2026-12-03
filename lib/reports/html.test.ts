import { describe, expect, it } from "vitest"
import {
  decodeEntities,
  extractSearchText,
  extractTitle,
  REPORT_SEARCH_TEXT_MAX_LENGTH,
  REPORT_TITLE_MAX_LENGTH,
} from "@/lib/reports/html"

describe("extractTitle", () => {
  it("takes the first <title>", () => {
    const html = "<html><head><title>Tax plan 2025</title></head><body><svg><title>chart</title></svg></body></html>"
    expect(extractTitle(html, "plan.html")).toBe("Tax plan 2025")
  })

  it("accepts attributes and mixed case on the tag", () => {
    expect(extractTitle('<TITLE lang="en">Budget</Title >', "a.html")).toBe("Budget")
  })

  it("decodes entities and collapses whitespace", () => {
    const html = "<title>\n  Pension &amp; ISA&nbsp;&mdash;\t&#8220;options&#x201D;  </title>"
    expect(extractTitle(html, "a.html")).toBe("Pension & ISA — “options”")
  })

  it("falls back to the filename without extension when the title is missing or empty", () => {
    expect(extractTitle("<body>no title</body>", "Mortgage review.html")).toBe("Mortgage review")
    expect(extractTitle("<title>   </title>", "notes.v2.htm")).toBe("notes.v2")
    expect(extractTitle("<title>&nbsp;</title>", "x.html")).toBe("x")
  })

  it("falls back further when the filename has nothing but an extension", () => {
    expect(extractTitle("", ".html")).toBe(".html")
    expect(extractTitle("", "  ")).toBe("Untitled report")
  })

  it("caps the title length", () => {
    const title = extractTitle(`<title>${"a".repeat(500)}</title>`, "a.html")
    expect(title).toHaveLength(REPORT_TITLE_MAX_LENGTH)
  })

  it("ignores a <title> inside a comment, script or template", () => {
    const html =
      "<!-- <title>old</title> --><script>s='<title>js</title>'</script><template><title>t</title></template>"
    expect(extractTitle(`${html}<title>Real</title>`, "a.html")).toBe("Real")
  })

  it("reads a title whose tag holds a > in an attribute", () => {
    expect(extractTitle('<title data-x="a > b">Real</title>', "a.html")).toBe("Real")
  })

  it("reads an unclosed title to the end of the input", () => {
    expect(extractTitle("<title>Open  &amp; ended\n", "a.html")).toBe("Open & ended")
  })
})

describe("decodeEntities", () => {
  it("decodes named, decimal and hex entities in one pass", () => {
    expect(decodeEntities("&lt;b&gt; &quot;x&quot; &#39;y&#39; &#x41;&#66; &euro;5")).toBe("<b> \"x\" 'y' AB €5")
    expect(decodeEntities("&amp;lt;")).toBe("&lt;")
  })

  it("leaves unknown or invalid entities alone", () => {
    expect(decodeEntities("&unknown; &#0; &#xD800; &#99999999; & alone")).toBe(
      "&unknown; &#0; &#xD800; &#99999999; & alone"
    )
  })

  it("only knows its own entity names, not inherited object keys", () => {
    expect(decodeEntities("&constructor; &toString; &__proto__; &hasOwnProperty;")).toBe(
      "&constructor; &toString; &__proto__; &hasOwnProperty;"
    )
  })
})

describe("extractSearchText", () => {
  it("drops script, style, noscript, template and comments", () => {
    const html = `<!doctype html><html><head><style>.a{color:red}</style>
      <script type="module">const secret = "<p>hidden</p>"</script></head>
      <body><!-- a comment --><h1>Pension</h1><noscript>enable js</noscript>
      <template><p>later</p></template><p>Contribute more</p></body></html>`
    expect(extractSearchText(html)).toBe("Pension Contribute more")
  })

  it("drops an unterminated script and comment to the end", () => {
    expect(extractSearchText("<p>kept</p><script>var a = 1")).toBe("kept")
    expect(extractSearchText("<p>kept</p><!-- open")).toBe("kept")
  })

  it("separates text from adjacent tags and decodes entities", () => {
    expect(extractSearchText("<td>A&amp;B</td><td>&pound;1,200</td><br/>x &lt; y")).toBe("A&B £1,200 x < y")
  })

  it("collapses whitespace", () => {
    expect(extractSearchText("<p>\n\t one   two three </p>\n")).toBe("one two three")
  })

  it("caps the text without splitting a surrogate pair", () => {
    expect(extractSearchText(`<p>${"x".repeat(REPORT_SEARCH_TEXT_MAX_LENGTH + 50)}</p>`)).toHaveLength(
      REPORT_SEARCH_TEXT_MAX_LENGTH
    )
    const text = extractSearchText(`${"x".repeat(REPORT_SEARCH_TEXT_MAX_LENGTH - 1)}😀`)
    expect(text).toHaveLength(REPORT_SEARCH_TEXT_MAX_LENGTH - 1)
  })

  it("returns an empty string for markup without text", () => {
    expect(extractSearchText("<div><img src=x></div>")).toBe("")
  })

  it("does not let a comment opener inside script or style raw text swallow later text", () => {
    expect(extractSearchText('<script>var s = "<!--"</script><p>visible</p>')).toBe("visible")
    expect(extractSearchText("<style>/* <!-- */</style>after<!-- c -->end")).toBe("after end")
  })

  it("only closes raw text on its own end tag", () => {
    expect(extractSearchText("<script>a = '</scripts>'; b = '</style>'</SCRIPT >shown")).toBe("shown")
  })

  it("excludes nested templates fully", () => {
    expect(extractSearchText("<template><template>a</template>b</template>c")).toBe("c")
    expect(extractSearchText("x</template>y")).toBe("x y")
  })

  it("keeps a lone < that does not start a tag as text", () => {
    expect(extractSearchText("<p>1 < 2 and 3<4</p>")).toBe("1 < 2 and 3<4")
  })

  it("drops an unterminated tag to the end of the input", () => {
    expect(extractSearchText("<p>kept</p><a href='x")).toBe("kept")
  })

  it("decodes an entity that falls on a decoding window boundary", () => {
    for (let pad = 8185; pad <= 8195; pad++) {
      const text = extractSearchText(`${"x".repeat(pad)} &amp; y`)
      expect(text.endsWith(" & y"), String(pad)).toBe(true)
    }
  })

  it("decodes a zero-padded numeric reference that crosses a decoding window like decodeEntities", () => {
    for (const zeros of [100, 9000, 20_000]) {
      const reference = `&#${"0".repeat(zeros)}65;`
      expect(decodeEntities(reference)).toBe("A")
      for (const pad of [10, 8100, 8150, 8191, 8192]) {
        const text = extractSearchText(`${"x".repeat(pad)} ${reference} y`)
        expect(text.endsWith(" A y"), `${zeros}/${pad}`).toBe(true)
      }
    }
    expect(extractSearchText(`${"x".repeat(8180)} &#x${"0".repeat(50)}41; y`).endsWith(" A y")).toBe(true)
  })

  it("does not decode a reference split by markup or broken off by another character", () => {
    expect(extractSearchText(`${"x".repeat(8190)} &am<b></b>p; &amp y`).endsWith(" &am p; &amp y")).toBe(true)
  })

  it("keeps a > inside a quoted attribute value in the tag", () => {
    expect(extractSearchText('<div data-label="a > b">shown</div>')).toBe("shown")
    expect(extractSearchText("<div title = 'x > y' class=z>shown</div>")).toBe("shown")
    expect(extractSearchText('<td data-x="1" data-y="2 > 1">cell</td><p a="">next</p>')).toBe("cell next")
  })

  it("treats quotes outside an attribute value as ordinary characters", () => {
    expect(extractSearchText('<p a"b>text</p>')).toBe("text")
    expect(extractSearchText('<p a=x"y>text"</p>')).toBe('text"')
  })

  it("ends a raw text element at a closing tag whose attribute holds a >", () => {
    expect(extractSearchText('<script>x</script data-a=">">shown')).toBe("shown")
  })

  it("ends a doctype or bogus comment at the first > whatever the quotes", () => {
    expect(extractSearchText('<!DOCTYPE html PUBLIC "a>b">c')).toBe('b">c')
  })

  it("drops a tag whose quoted value never closes to the end of the input", () => {
    expect(extractSearchText('<p>kept</p><a title="x>never')).toBe("kept")
  })

  it("fills the cap from text with a lot of whitespace", () => {
    const text = extractSearchText("a \n\t ".repeat(REPORT_SEARCH_TEXT_MAX_LENGTH))
    expect(text).toHaveLength(REPORT_SEARCH_TEXT_MAX_LENGTH)
    expect(text.startsWith("a a a")).toBe(true)
  })
})

describe("pathological input", () => {
  const timed = <T>(run: () => T): { result: T; ms: number } => {
    const started = performance.now()
    const result = run()
    return { result, ms: performance.now() - started }
  }

  it("handles many unterminated tags in linear time", () => {
    const { result, ms } = timed(() => extractSearchText("<a ".repeat(200_000)))
    expect(result).toBe("")
    expect(ms).toBeLessThan(2000)
  })

  it("handles many lone < characters in linear time", () => {
    const { result, ms } = timed(() => extractSearchText("1 < 2 <<".repeat(500_000)))
    expect(result).toHaveLength(REPORT_SEARCH_TEXT_MAX_LENGTH)
    expect(ms).toBeLessThan(2000)
  })

  it("handles many title openers without a closer in linear time", () => {
    const html = "<title>".repeat(100_000)
    const { result, ms } = timed(() => extractTitle(html, "a.html"))
    expect(result.length).toBeLessThanOrEqual(REPORT_TITLE_MAX_LENGTH)
    expect(ms).toBeLessThan(2000)
    const search = timed(() => extractSearchText(html))
    expect(search.result).toBe("")
    expect(search.ms).toBeLessThan(2000)
  })

  it("handles an unterminated script or comment over megabytes in linear time", () => {
    for (const html of ["<script>" + "x".repeat(5_000_000), "<!--" + "x".repeat(5_000_000)]) {
      const { result, ms } = timed(() => extractSearchText(`<p>before</p>${html}`))
      expect(result).toBe("before")
      expect(ms).toBeLessThan(2000)
      expect(extractTitle(html, "fallback.html")).toBe("fallback")
    }
  })

  it("handles huge zero-padded or never-ending references in linear time", () => {
    for (const html of [`&#${"0".repeat(5_000_000)}65;`, `x &${"a".repeat(5_000_000)}`, "&#0".repeat(2_000_000)]) {
      const { result, ms } = timed(() => extractSearchText(html))
      expect(result.length).toBeLessThanOrEqual(REPORT_SEARCH_TEXT_MAX_LENGTH)
      expect(ms).toBeLessThan(2000)
    }
  })

  it("handles many unclosed or crossing attribute quotes in linear time", () => {
    for (const html of ['<a b="'.repeat(500_000), '<a b="c>'.repeat(500_000), "<a b=c ".repeat(500_000)]) {
      const { ms } = timed(() => extractSearchText(html))
      expect(ms).toBeLessThan(2000)
      expect(timed(() => extractTitle(`<title>${html}`, "a.html")).ms).toBeLessThan(2000)
    }
  })

  it("stops reading text once the cap is reached", () => {
    const { result, ms } = timed(() => extractSearchText(`<p>${"word ".repeat(4_000_000)}</p>`))
    expect(result).toHaveLength(REPORT_SEARCH_TEXT_MAX_LENGTH)
    expect(ms).toBeLessThan(2000)
  })
})

describe("NUL in report text", () => {
  it("drops U+0000 from the title, the filename fallback and the search text", () => {
    const html = Buffer.from("<title>Tax\u0000 plan</title><p>in\u0000come \u0000 2025</p>", "utf8").toString("utf8")
    expect(extractTitle(html, "a.html")).toBe("Tax plan")
    expect(extractTitle("<title>\u0000</title>", "pl\u0000an.html")).toBe("plan")
    expect(extractSearchText(html)).toBe("Tax plan income 2025")
  })

  it("keeps a NUL character reference literal instead of decoding it", () => {
    expect(extractSearchText("<p>a&#0;b&#x0;c</p>")).toBe("a&#0;b&#x0;c")
  })
})
