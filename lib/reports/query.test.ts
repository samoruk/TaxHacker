import { describe, expect, it } from "vitest"
import { escapeLikePattern, isReportId, reportListQuery, reportSearchQuery } from "@/lib/reports/query"

const USER = "11111111-2222-3333-4444-555555555555"

describe("reportListQuery", () => {
  it("lists every report of the user without search text when nothing is set", () => {
    expect(reportListQuery(USER)).toEqual({ where: { userId: USER }, withSearchText: false })
    expect(reportListQuery(USER, { q: "   ", tag: " " })).toEqual({ where: { userId: USER }, withSearchText: false })
    expect(reportListQuery(USER, { q: null, tag: null })).toEqual({ where: { userId: USER }, withSearchText: false })
  })

  it("filters by the normalised tag", () => {
    expect(reportListQuery(USER, { tag: "  Tax   Year " })).toEqual({
      where: { userId: USER, tags: { has: "tax year" } },
      withSearchText: false,
    })
  })

  it("searches title and search text case-insensitively, or an equal tag, and asks for search text", () => {
    expect(reportListQuery(USER, { q: "  Pension   Plan " })).toEqual({
      where: {
        userId: USER,
        OR: [
          { title: { contains: "Pension Plan", mode: "insensitive" } },
          { searchText: { contains: "Pension Plan", mode: "insensitive" } },
          { tags: { has: "pension plan" } },
        ],
      },
      withSearchText: true,
    })
  })

  it("combines a tag filter with a search", () => {
    const { where, withSearchText } = reportListQuery(USER, { q: "isa", tag: "Savings" })
    expect(where.userId).toBe(USER)
    expect(where.tags).toEqual({ has: "savings" })
    expect(where.OR).toHaveLength(3)
    expect(withSearchText).toBe(true)
  })
})

describe("reportListQuery wildcards", () => {
  it("escapes %, _ and backslash in the contains operands but keeps the plain query for the tag", () => {
    const { where } = reportListQuery(USER, { q: String.raw`50% off_A\b` })
    expect(where.OR).toEqual([
      { title: { contains: String.raw`50\% off\_A\\b`, mode: "insensitive" } },
      { searchText: { contains: String.raw`50\% off\_A\\b`, mode: "insensitive" } },
      { tags: { has: String.raw`50% off_a\b` } },
    ])
  })

  it("does not turn a lone % into a match-everything search", () => {
    const { where } = reportListQuery(USER, { q: "%" })
    expect(where.OR?.[0]).toEqual({ title: { contains: String.raw`\%`, mode: "insensitive" } })
  })
})

describe("NUL in filters", () => {
  it("is stripped from the query and the tag", () => {
    const { where } = reportListQuery(USER, { q: "pen\0sion", tag: "ta\0x" })
    expect(where.tags).toEqual({ has: "tax" })
    expect(where.OR?.[0]).toEqual({ title: { contains: "pension", mode: "insensitive" } })
    expect(JSON.stringify(where)).not.toContain(String.raw`\u0000`)
  })

  it("leaves no filter when only NUL was given", () => {
    expect(reportListQuery(USER, { q: "\0", tag: "\0" })).toEqual({ where: { userId: USER }, withSearchText: false })
    expect(reportSearchQuery(" a\0b ")).toBe("ab")
  })
})

describe("escapeLikePattern", () => {
  it("escapes only the LIKE metacharacters", () => {
    expect(escapeLikePattern(String.raw`a%b_c\d`)).toBe(String.raw`a\%b\_c\\d`)
    expect(escapeLikePattern("plain text")).toBe("plain text")
  })
})

describe("reportSearchQuery", () => {
  it("trims and collapses whitespace", () => {
    expect(reportSearchQuery(" a \n\t b ")).toBe("a b")
    expect(reportSearchQuery(undefined)).toBe("")
  })
})

describe("isReportId", () => {
  it("accepts a uuid in either case", () => {
    expect(isReportId(USER)).toBe(true)
    expect(isReportId("AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE")).toBe(true)
  })

  it("rejects anything else", () => {
    expect(isReportId("not-a-uuid")).toBe(false)
    expect(isReportId(`${USER}x`)).toBe(false)
    expect(isReportId("")).toBe(false)
    expect(isReportId(42)).toBe(false)
    expect(isReportId(null)).toBe(false)
  })
})
