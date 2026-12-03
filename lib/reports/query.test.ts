import { describe, expect, it } from "vitest"
import { isReportId, reportListQuery, reportSearchQuery } from "@/lib/reports/query"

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
