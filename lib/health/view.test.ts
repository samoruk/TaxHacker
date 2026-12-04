import { describe, expect, it } from "vitest"
import { HealthCheck, HealthCheckId, HealthDetail, HealthLevel } from "@/lib/health/checks"
import {
  fixLink,
  HEALTH_DETAIL_LIMIT,
  healthBadge,
  healthSections,
  isFileLink,
  visibleDetails,
} from "@/lib/health/view"

function check(id: HealthCheckId, level: HealthLevel, count: number, href: string | null = "/somewhere"): HealthCheck {
  return { id, title: id, description: `${id} description`, count, level, href }
}

function details(n: number): HealthDetail[] {
  return Array.from({ length: n }, (_, i) => ({ label: `row ${i + 1}` }))
}

describe("healthSections", () => {
  it("puts problems with a count first, info with a count second and every zero check in the clear list", () => {
    const sections = healthSections([
      check("mismatch", "problem", 3),
      check("orphan-files", "problem", 0),
      check("small-gap", "info", 0),
      check("odd-dates", "problem", 2),
      check("duplicates", "info", 7),
      check("unsorted-waiting", "problem", 0),
    ])
    expect(sections.problems.map((c) => c.id)).toEqual(["mismatch", "odd-dates"])
    expect(sections.info.map((c) => c.id)).toEqual(["duplicates"])
    expect(sections.clear.map((c) => c.id)).toEqual(["orphan-files", "unsorted-waiting", "small-gap"])
    expect(sections.problemCount).toBe(5)
  })

  it("is all clear when no problem check found anything, even with info counts", () => {
    const sections = healthSections([check("mismatch", "problem", 0), check("other-items", "info", 12)])
    expect(sections.problems).toEqual([])
    expect(sections.problemCount).toBe(0)
    expect(sections.info.map((c) => c.id)).toEqual(["other-items"])
  })

  it("handles no checks at all", () => {
    expect(healthSections([])).toEqual({ problems: [], info: [], clear: [], problemCount: 0 })
  })
})

describe("fixLink", () => {
  it("labels the check's link", () => {
    expect(fixLink(check("mismatch", "problem", 1, "/transactions?itemsCheck=mismatch"))).toEqual({
      label: "Show these receipts",
      href: "/transactions?itemsCheck=mismatch",
    })
    expect(fixLink(check("missing-unit-price", "info", 1, "/settings/backups"))?.label).toContain("Rebuild item data")
  })

  it("returns null when only the detail rows lead to the fix", () => {
    expect(fixLink(check("orphan-files", "problem", 2, null))).toBeNull()
  })
})

describe("visibleDetails", () => {
  it("shows up to the limit and counts the rest", () => {
    const result = visibleDetails(details(13))
    expect(result.shown).toHaveLength(HEALTH_DETAIL_LIMIT)
    expect(result.shown[0].label).toBe("row 1")
    expect(result.more).toBe(3)
  })

  it("shows everything under the limit", () => {
    expect(visibleDetails(details(4))).toEqual({ shown: details(4), more: 0 })
    expect(visibleDetails(details(HEALTH_DETAIL_LIMIT)).more).toBe(0)
  })

  it("treats missing details as none and a negative limit as zero", () => {
    expect(visibleDetails(undefined)).toEqual({ shown: [], more: 0 })
    expect(visibleDetails(details(2), -1)).toEqual({ shown: [], more: 2 })
  })
})

describe("healthBadge", () => {
  it("is hidden at zero, null, undefined and garbage", () => {
    expect(healthBadge(0)).toBeNull()
    expect(healthBadge(null)).toBeNull()
    expect(healthBadge(undefined)).toBeNull()
    expect(healthBadge(Number.NaN)).toBeNull()
    expect(healthBadge(-2)).toBeNull()
  })

  it("shows the count and caps it", () => {
    expect(healthBadge(1)).toBe("1")
    expect(healthBadge(99)).toBe("99")
    expect(healthBadge(100)).toBe("99+")
  })
})

describe("isFileLink", () => {
  it("spots file preview links", () => {
    expect(isFileLink("/files/preview/abc")).toBe(true)
    expect(isFileLink("/transactions/abc")).toBe(false)
    expect(isFileLink("/files")).toBe(false)
  })
})
