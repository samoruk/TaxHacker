import { describe, expect, it } from "vitest"
import { reportDownloadHref, reportHref, reportListFilters, reportRawHref, reportsListHref } from "@/lib/reports/links"

const ID = "3f2a8c1e-9b4d-4e7a-8c21-5d6f7a8b9c0d"

describe("reportListFilters", () => {
  it("normalises the query and the tag", () => {
    expect(reportListFilters({ q: "  pension   plan ", tag: " Tax  Year " })).toEqual({
      q: "pension plan",
      tag: "tax year",
    })
  })

  it("takes the first value of a repeated parameter", () => {
    expect(reportListFilters({ q: ["isa", "kiwisaver"], tag: ["b", "a"] })).toEqual({ q: "isa", tag: "b" })
  })

  it("answers empty filters when nothing usable is set", () => {
    expect(reportListFilters({})).toEqual({ q: "", tag: "" })
    expect(reportListFilters({ q: "   ", tag: " , " })).toEqual({ q: "", tag: "" })
    expect(reportListFilters({ q: [], tag: [] })).toEqual({ q: "", tag: "" })
  })

  it("drops NUL from both", () => {
    expect(reportListFilters({ q: "a\0b", tag: "t\0ax" })).toEqual({ q: "ab", tag: "tax" })
  })
})

describe("reportsListHref", () => {
  it("links the bare list when no filter is set", () => {
    expect(reportsListHref({})).toBe("/reports")
    expect(reportsListHref({ q: "", tag: "" })).toBe("/reports")
  })

  it("encodes the query and the tag", () => {
    expect(reportsListHref({ q: "50% & more", tag: "tax year" })).toBe("/reports?q=50%25+%26+more&tag=tax+year")
    expect(reportsListHref({ tag: "налоги" })).toBe("/reports?tag=%D0%BD%D0%B0%D0%BB%D0%BE%D0%B3%D0%B8")
  })

  it("round-trips through URLSearchParams", () => {
    const href = reportsListHref({ q: "a+b=c?", tag: "x/y" })
    const params = new URLSearchParams(href.slice(href.indexOf("?") + 1))
    expect(params.get("q")).toBe("a+b=c?")
    expect(params.get("tag")).toBe("x/y")
  })
})

describe("reportHref", () => {
  it("links the report page", () => {
    expect(reportHref(ID)).toBe(`/reports/${ID}`)
  })

  it("encodes anything that is not a plain id", () => {
    expect(reportHref("a/b")).toBe("/reports/a%2Fb")
  })
})

describe("reportRawHref and reportDownloadHref", () => {
  it("point at the routes under the report", () => {
    expect(reportRawHref(ID)).toBe(`/reports/${ID}/raw`)
    expect(reportDownloadHref(ID)).toBe(`/reports/${ID}/download`)
  })

  it("encode the id", () => {
    expect(reportRawHref("a/b")).toBe("/reports/a%2Fb/raw")
    expect(reportDownloadHref("a?b")).toBe("/reports/a%3Fb/download")
  })
})
