import { describe, expect, it } from "vitest"
import { searchExcerpt } from "@/lib/reports/excerpt"

const words = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => `word${String(from + i).padStart(3, "0")}`).join(" ")

describe("searchExcerpt", () => {
  it("returns the whole text when it is short", () => {
    expect(searchExcerpt("Pay more into the pension", "pension")).toBe("Pay more into the pension")
  })

  it("starts at the beginning without a leading ellipsis when the match is near the start", () => {
    const text = `Pension advice ${words(0, 60)}`
    const excerpt = searchExcerpt(text, "pension")!
    expect(excerpt.startsWith("Pension advice")).toBe(true)
    expect(excerpt.endsWith("…")).toBe(true)
    expect(excerpt.length).toBeLessThanOrEqual(161)
  })

  it("centres on a match in the middle with ellipses on both cut ends", () => {
    const text = `${words(0, 60)} ISA allowance ${words(100, 60)}`
    const excerpt = searchExcerpt(text, "isa allowance")!
    expect(excerpt.startsWith("…")).toBe(true)
    expect(excerpt.endsWith("…")).toBe(true)
    expect(excerpt).toContain("ISA allowance")
    expect(excerpt.length).toBeLessThanOrEqual(162)
    expect(excerpt).toMatch(/^…word\d{3} /)
    expect(excerpt).toMatch(/ word\d{3}…$/)
  })

  it("fills the window backwards when the match is at the end", () => {
    const text = `${words(0, 60)} final mortgage`
    const excerpt = searchExcerpt(text, "MORTGAGE")!
    expect(excerpt.startsWith("…")).toBe(true)
    expect(excerpt.endsWith("final mortgage")).toBe(true)
    expect(excerpt.length).toBeGreaterThan(140)
  })

  it("matches case-insensitively and collapses whitespace in the query", () => {
    expect(searchExcerpt("Capital Gains tax", "  capital   gains ")).toBe("Capital Gains tax")
    expect(searchExcerpt("Straße und mehr", "STRASSE")).toBeNull()
    expect(searchExcerpt("ÄRGER mit dem Amt", "ärger")).toBe("ÄRGER mit dem Amt")
  })

  it("treats regex characters in the query literally", () => {
    expect(searchExcerpt("cost (net) is 5.00", "(net)")).toBe("cost (net) is 5.00")
    expect(searchExcerpt("costxnetx", "c.st")).toBeNull()
  })

  it("never splits a surrogate pair at either cut end", () => {
    const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
    for (const pad of ["", "a"]) {
      for (const tail of ["", "b"]) {
        const text = `${pad}${"😀".repeat(100)} match ${"😀".repeat(100)}${tail}`
        const excerpt = searchExcerpt(text, "match")!
        expect(excerpt, `${pad}|${tail}`).not.toMatch(lone)
        expect(excerpt.startsWith("…😀")).toBe(true)
        expect(excerpt.endsWith("😀…")).toBe(true)
        expect(excerpt).toContain(" match ")
      }
    }
  })

  it("returns null without a match, an empty query or empty text", () => {
    expect(searchExcerpt("pension advice", "isa")).toBeNull()
    expect(searchExcerpt("pension advice", "   ")).toBeNull()
    expect(searchExcerpt("", "isa")).toBeNull()
  })
})
