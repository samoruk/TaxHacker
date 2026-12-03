import { describe, expect, it } from "vitest"
import { countTags, normalizeTags, REPORT_TAG_MAX_LENGTH, REPORT_TAGS_MAX, tagSuggestions } from "@/lib/reports/tags"

describe("normalizeTags", () => {
  it("trims, lowercases and collapses inner whitespace", () => {
    expect(normalizeTags(["  Pension ", "Tax   Year\t2025"])).toEqual(["pension", "tax year 2025"])
  })

  it("splits a typed string on commas", () => {
    expect(normalizeTags("ISA, pension ,,mortgage")).toEqual(["isa", "pension", "mortgage"])
  })

  it("drops empties and duplicates, keeping first order", () => {
    expect(normalizeTags(["b", "", "  ", "A", "B", "a "])).toEqual(["b", "a"])
    expect(normalizeTags("")).toEqual([])
    expect(normalizeTags([])).toEqual([])
  })

  it("caps tag length and dedupes after the cut", () => {
    const long = "x".repeat(REPORT_TAG_MAX_LENGTH + 10)
    expect(normalizeTags([long, `${"x".repeat(REPORT_TAG_MAX_LENGTH)}yy`])).toEqual(["x".repeat(REPORT_TAG_MAX_LENGTH)])
  })

  it("caps the number of tags", () => {
    const many = Array.from({ length: REPORT_TAGS_MAX + 5 }, (_, i) => `t${i}`)
    const tags = normalizeTags(many)
    expect(tags).toHaveLength(REPORT_TAGS_MAX)
    expect(tags[0]).toBe("t0")
    expect(tags.at(-1)).toBe(`t${REPORT_TAGS_MAX - 1}`)
  })
})

describe("countTags", () => {
  it("counts tags across reports, most used first, then by name", () => {
    const reports = [{ tags: ["tax", "pension"] }, { tags: ["tax", "isa"] }, { tags: ["isa", "tax"] }, { tags: [] }]
    expect(countTags(reports)).toEqual([
      { tag: "tax", count: 3 },
      { tag: "isa", count: 2 },
      { tag: "pension", count: 1 },
    ])
  })

  it("counts a tag once per report and handles an empty library", () => {
    expect(countTags([{ tags: ["b", "b", "a"] }])).toEqual([
      { tag: "a", count: 1 },
      { tag: "b", count: 1 },
    ])
    expect(countTags([])).toEqual([])
  })
})

describe("tagSuggestions", () => {
  const all = [
    { tag: "tax", count: 5 },
    { tag: "kiwisaver", count: 3 },
    { tag: "pension tax", count: 2 },
    { tag: "taxes", count: 1 },
  ]

  it("offers every tag not on the report, most used first, when nothing is typed", () => {
    expect(tagSuggestions(all, ["kiwisaver"], "")).toEqual(["tax", "pension tax", "taxes"])
  })

  it("puts prefix matches before other matches", () => {
    expect(tagSuggestions(all, [], "tax")).toEqual(["tax", "taxes", "pension tax"])
  })

  it("matches case and whitespace insensitively", () => {
    expect(tagSuggestions(all, [], "  PENSION   t")).toEqual(["pension tax"])
  })

  it("leaves out tags already on the report and answers empty when nothing matches", () => {
    expect(tagSuggestions(all, ["tax", "taxes"], "tax")).toEqual(["pension tax"])
    expect(tagSuggestions(all, [], "mortgage")).toEqual([])
  })

  it("stops at the limit", () => {
    expect(tagSuggestions(all, [], "", 2)).toEqual(["tax", "kiwisaver"])
    expect(tagSuggestions(all, [], "", -1)).toEqual([])
  })
})
