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
})
