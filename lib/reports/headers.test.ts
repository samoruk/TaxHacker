import { describe, expect, it } from "vitest"
import { reportEncoding } from "@/lib/reports/decode"
import {
  REPORT_FILENAME_MAX_CHARS,
  REPORT_SANDBOX,
  reportDownloadHeaders,
  reportViewHeaders,
} from "@/lib/reports/headers"

const disposition = (filename: string) => reportDownloadHeaders(filename, "utf-8")["Content-Disposition"]

describe("reportViewHeaders", () => {
  it("serves html under the sandbox CSP with every flag the viewer needs", () => {
    const headers = reportViewHeaders("utf-8")
    const csp = headers["Content-Security-Policy"]
    expect(csp).toBe(`sandbox ${REPORT_SANDBOX}`)
    for (const flag of ["allow-scripts", "allow-popups", "allow-forms", "allow-modals", "allow-downloads"]) {
      expect(csp.split(" ")).toContain(flag)
    }
    expect(headers["Content-Type"]).toBe("text/html; charset=utf-8")
    expect(headers["X-Content-Type-Options"]).toBe("nosniff")
    expect(headers["Referrer-Policy"]).toBe("no-referrer")
    expect(headers["Cache-Control"]).toBe("private, no-store")
    expect(headers["Content-Disposition"]).toBeUndefined()
  })

  it("never grants the app's origin", () => {
    expect(reportViewHeaders("utf-8")["Content-Security-Policy"]).not.toContain("allow-same-origin")
    expect(REPORT_SANDBOX).not.toContain("allow-same-origin")
    expect(REPORT_SANDBOX).not.toContain("allow-top-navigation")
  })

  it("declares the charset the report's BOM names", () => {
    const utf16le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("<p>a</p>", "utf16le")])
    const utf16be = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from("<p>a</p>", "utf16le").swap16()])
    const utf8 = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("<p>a</p>")])
    const type = (bytes: Buffer) => reportViewHeaders(reportEncoding(bytes))["Content-Type"]
    expect(type(utf16le)).toBe("text/html; charset=utf-16le")
    expect(type(utf16be)).toBe("text/html; charset=utf-16be")
    expect(type(utf8)).toBe("text/html; charset=utf-8")
    expect(type(Buffer.from("<p>a</p>"))).toBe("text/html; charset=utf-8")
  })
})

describe("reportDownloadHeaders", () => {
  it("keeps the isolation headers and adds an attachment disposition", () => {
    const headers = reportDownloadHeaders("plan.html", "utf-8")
    expect(headers["Content-Security-Policy"]).toBe(`sandbox ${REPORT_SANDBOX}`)
    expect(headers["X-Content-Type-Options"]).toBe("nosniff")
    expect(headers["Content-Disposition"].startsWith("attachment; ")).toBe(true)
  })

  it("declares the given charset", () => {
    expect(reportDownloadHeaders("plan.html", "utf-16le")["Content-Type"]).toBe("text/html; charset=utf-16le")
  })

  it("passes a plain ASCII filename through both parameters", () => {
    expect(disposition("Tax plan 2025.html")).toBe(
      `attachment; filename="Tax plan 2025.html"; filename*=UTF-8''Tax%20plan%202025.html`
    )
  })

  it("gives a Cyrillic filename an ASCII fallback and the UTF-8 name", () => {
    expect(disposition("Отчёт 2025.html")).toBe(
      `attachment; filename="_ 2025.html"; filename*=UTF-8''%D0%9E%D1%82%D1%87%D1%91%D1%82%202025.html`
    )
  })

  it("drops accents in the fallback instead of replacing the letter", () => {
    expect(disposition("café.html")).toContain(`filename="cafe.html"`)
    expect(disposition("café.html")).toContain(`filename*=UTF-8''caf%C3%A9.html`)
  })

  it("strips quotes and backslashes so the quoted fallback cannot be broken out of", () => {
    const value = disposition(`say "hi"\\x.html`)
    expect(value).toContain(`filename="say hix.html"`)
    expect(value).toContain(`filename*=UTF-8''say%20hix.html`)
  })

  it("strips newlines and other control characters", () => {
    const value = disposition("a\r\nSet-Cookie: x=1\t.html")
    expect(value).not.toMatch(/[\r\n\t]/)
    expect(value).toContain(`filename="aSet-Cookie: x=1.html"`)
  })

  it("encodes the characters RFC 5987 leaves out of attr-char", () => {
    expect(disposition("it's (final)*.html")).toContain(`filename*=UTF-8''it%27s%20%28final%29%2A.html`)
  })

  it("strips quotes and backslashes that only appear after NFKD", () => {
    const value = disposition("＂hi＂＼x.html")
    expect(value).toContain(`filename="hix.html"`)
    expect(value).toContain(`filename*=UTF-8''%EF%BC%82hi%EF%BC%82%EF%BC%BCx.html`)
  })

  it("keeps percent-triplets out of the fallback", () => {
    const value = disposition("50%25 off %zz.html")
    expect(value).toContain(`filename="50_25 off %zz.html"`)
    expect(value).toContain(`filename*=UTF-8''50%2525%20off%20%25zz.html`)
  })

  it("bounds a long filename in both forms and keeps the extension", () => {
    const value = disposition(`${"a".repeat(2000)}.html`)
    const fallback = /filename="([^"]*)"/.exec(value)?.[1] ?? ""
    const encoded = /filename\*=UTF-8''(.*)$/.exec(value)?.[1] ?? ""
    expect(fallback).toHaveLength(REPORT_FILENAME_MAX_CHARS)
    expect(fallback.endsWith("a.html")).toBe(true)
    expect(encoded).toBe(fallback)
    expect(value.length).toBeLessThan(300)
  })

  it("never cuts a surrogate pair when bounding", () => {
    const value = disposition(`${"\u{1F600}".repeat(2000)}.html`)
    const encoded = /filename\*=UTF-8''(.*)$/.exec(value)?.[1] ?? ""
    expect(decodeURIComponent(encoded)).toBe(`${"\u{1F600}".repeat(REPORT_FILENAME_MAX_CHARS - 5)}.html`)
    expect(value.length).toBeLessThan(1500)
  })

  it("falls back to report.html when nothing usable is left", () => {
    expect(disposition("")).toBe(`attachment; filename="report.html"; filename*=UTF-8''report.html`)
    expect(disposition('"\n"')).toBe(`attachment; filename="report.html"; filename*=UTF-8''report.html`)
  })
})
