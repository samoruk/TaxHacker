import { describe, expect, it } from "vitest"
import { decodeReportBytes, stripNul } from "@/lib/reports/decode"
import { extractSearchText, extractTitle } from "@/lib/reports/html"

const HTML = "<html><head><title>Steuer Übersicht</title></head><body><p>Einkommen 2025</p></body></html>"

function utf16be(text: string): Buffer {
  return Buffer.from(text, "utf16le").swap16()
}

describe("decodeReportBytes", () => {
  it("reads UTF-16LE with a BOM, as PowerShell 5.1 Out-File writes it", () => {
    const html = decodeReportBytes(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(HTML, "utf16le")]))
    expect(html).toBe(HTML)
    expect(extractTitle(html, "a.html")).toBe("Steuer Übersicht")
    expect(extractSearchText(html)).toContain("Einkommen")
    expect(extractSearchText(html)).not.toContain("\u0000")
  })

  it("reads UTF-16BE with a BOM", () => {
    const html = decodeReportBytes(Buffer.concat([Buffer.from([0xfe, 0xff]), utf16be(HTML)]))
    expect(extractTitle(html, "a.html")).toBe("Steuer Übersicht")
    expect(extractSearchText(html)).toContain("Einkommen 2025")
  })

  it("drops a UTF-8 BOM and reads the rest as UTF-8", () => {
    const html = decodeReportBytes(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(HTML, "utf8")]))
    expect(html).toBe(HTML)
    expect(extractTitle(html, "a.html")).toBe("Steuer Übersicht")
  })

  it("reads bytes without a BOM as UTF-8", () => {
    expect(decodeReportBytes(Buffer.from(HTML, "utf8"))).toBe(HTML)
    expect(decodeReportBytes(Buffer.alloc(0))).toBe("")
  })

  it("decodes a truncated UTF-16 file without throwing", () => {
    const bytes = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("<p>ab</p>", "utf16le").subarray(0, -1)])
    expect(() => decodeReportBytes(bytes)).not.toThrow()
  })
})

describe("stripNul", () => {
  it("removes every U+0000 and leaves other text alone", () => {
    expect(stripNul("a\u0000b\u0000")).toBe("ab")
    expect(stripNul("plain")).toBe("plain")
  })
})
