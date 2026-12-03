import { describe, expect, it } from "vitest"
import {
  applyTagChanges,
  applyTagChangesWithinLimit,
  countTags,
  normalizeTags,
  REPORT_TAG_MAX_LENGTH,
  REPORT_TAGS_MAX,
  tagSuggestions,
} from "@/lib/reports/tags"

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

  it("drops NUL from tags, which postgres refuses in text", () => {
    expect(normalizeTags(["ta\u0000x", "\u0000", "Pen\u0000sion, \u0000isa"])).toEqual(["tax", "pension", "isa"])
  })

  it("caps the number of tags", () => {
    const many = Array.from({ length: REPORT_TAGS_MAX + 5 }, (_, i) => `t${i}`)
    const tags = normalizeTags(many)
    expect(tags).toHaveLength(REPORT_TAGS_MAX)
    expect(tags[0]).toBe("t0")
    expect(tags.at(-1)).toBe(`t${REPORT_TAGS_MAX - 1}`)
  })
})

describe("applyTagChanges", () => {
  it("adds a normalized tag after the current ones", () => {
    expect(applyTagChanges(["isa"], { add: ["  Pension "] })).toEqual(["isa", "pension"])
  })

  it("removes a tag and keeps the rest in order", () => {
    expect(applyTagChanges(["isa", "pension", "mortgage"], { remove: ["pension"] })).toEqual(["isa", "mortgage"])
  })

  it("merges a change made from a stale view with what another tab saved meanwhile", () => {
    // tab A saw ["isa"] and adds "pension"; tab B already replaced the row's tags with ["isa", "mortgage"]
    expect(applyTagChanges(["isa", "mortgage"], { add: ["pension"] })).toEqual(["isa", "mortgage", "pension"])
    // tab B removes "isa" after tab A added "pension"
    expect(applyTagChanges(["isa", "mortgage", "pension"], { remove: ["isa"] })).toEqual(["mortgage", "pension"])
  })

  it("ignores a duplicate add and the removal of an absent tag", () => {
    expect(applyTagChanges(["isa"], { add: ["ISA"], remove: ["gone"] })).toEqual(["isa"])
  })

  it("removes a stored tag whatever case the request uses and clears the last tag", () => {
    expect(applyTagChanges(["isa"], { remove: [" ISA "] })).toEqual([])
    expect(applyTagChanges([], {})).toEqual([])
  })

  it("keeps the tag cap", () => {
    const full = Array.from({ length: REPORT_TAGS_MAX }, (_, index) => `t${index}`)
    expect(applyTagChanges(full, { add: ["extra"] })).toEqual(full)
  })
})

describe("applyTagChangesWithinLimit", () => {
  const full = Array.from({ length: REPORT_TAGS_MAX }, (_, index) => `t${index}`)

  it("applies a change that fits", () => {
    expect(applyTagChangesWithinLimit(["isa"], { add: [" Pension "] })).toEqual(["isa", "pension"])
    expect(applyTagChangesWithinLimit(full, { remove: ["t0"] })).toEqual(full.slice(1))
  })

  it("refuses an add the cap would drop, including one rebased onto tags another tab filled up", () => {
    expect(applyTagChangesWithinLimit(full, { add: ["extra"] })).toBeNull()
    expect(applyTagChangesWithinLimit(full.slice(0, REPORT_TAGS_MAX - 1), { add: ["a", "b"] })).toBeNull()
  })

  it("refuses more distinct additions than the cap, even to an empty report", () => {
    const additions = Array.from({ length: REPORT_TAGS_MAX + 1 }, (_, index) => `a${index}`)
    expect(applyTagChangesWithinLimit([], { add: additions })).toBeNull()
    expect(applyTagChangesWithinLimit([], { add: [additions.join(",")] })).toBeNull()
    expect(applyTagChangesWithinLimit([], { add: additions.slice(0, REPORT_TAGS_MAX) })).toHaveLength(REPORT_TAGS_MAX)
    expect(applyTagChangesWithinLimit([], { add: [...additions.slice(0, REPORT_TAGS_MAX), "A0", " a1 "] })).toEqual(
      additions.slice(0, REPORT_TAGS_MAX)
    )
  })

  it("accepts an add already on the report and an add made room for by a removal", () => {
    expect(applyTagChangesWithinLimit(full, { add: ["T3"] })).toEqual(full)
    expect(applyTagChangesWithinLimit(full, { add: ["extra"], remove: ["t0"] })).toEqual([...full.slice(1), "extra"])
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
