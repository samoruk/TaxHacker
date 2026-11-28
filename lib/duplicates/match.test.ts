import { describe, expect, it } from "vitest"
import {
  buildDuplicateCheck,
  duplicateScore,
  EXACT_SCORE,
  isExactDuplicate,
  normalizeMerchant,
  rankCandidates,
  toDuplicateSummary,
  type DuplicateDraft,
} from "@/lib/duplicates/match"

const day = (iso: string) => new Date(`${iso}T00:00:00Z`)

const draft: DuplicateDraft = {
  merchant: "New World Thorndon",
  total: 7261,
  currencyCode: "NZD",
  issuedAt: day("2025-04-12"),
}

describe("normalizeMerchant", () => {
  it("lowercases, strips punctuation and accents, collapses spaces", () => {
    expect(normalizeMerchant("  NEW WORLD   Thorndon ")).toBe("new world thorndon")
    expect(normalizeMerchant("Café Nero!")).toBe("cafe nero")
    expect(normalizeMerchant("PAK'nSAVE Kilbirnie")).toBe("pak nsave kilbirnie")
  })

  it("drops words that do not identify the store", () => {
    expect(normalizeMerchant("The Warehouse Ltd")).toBe("warehouse")
    expect(normalizeMerchant("Farro Fresh NZ Limited")).toBe("farro fresh")
    expect(normalizeMerchant("Bed & Bath")).toBe("bed bath")
  })

  it("returns an empty string for empty input", () => {
    expect(normalizeMerchant("")).toBe("")
    expect(normalizeMerchant(null)).toBe("")
    expect(normalizeMerchant(undefined)).toBe("")
    expect(normalizeMerchant(" - ")).toBe("")
  })
})

describe("isExactDuplicate", () => {
  it("matches the same merchant, total, calendar day and currency", () => {
    expect(isExactDuplicate(draft, { ...draft, merchant: "NEW WORLD THORNDON" })).toBe(true)
  })

  it("needs a merchant, total and date on the draft", () => {
    expect(isExactDuplicate({ ...draft, merchant: "" }, { ...draft, merchant: "" })).toBe(false)
    expect(isExactDuplicate({ ...draft, total: null }, { ...draft, total: null })).toBe(false)
    expect(isExactDuplicate({ ...draft, issuedAt: null }, { ...draft, issuedAt: null })).toBe(false)
  })

  it("compares the Auckland calendar day, not the instant", () => {
    // 11:00 UTC on the 12th is still the 12th in Auckland
    expect(isExactDuplicate(draft, { ...draft, issuedAt: new Date("2025-04-12T11:00:00Z") })).toBe(true)
    // 13:00 UTC on the 12th is already the 13th in Auckland
    expect(isExactDuplicate(draft, { ...draft, issuedAt: new Date("2025-04-12T13:00:00Z") })).toBe(false)
  })
})

describe("duplicateScore", () => {
  it("scores an exact match highest", () => {
    expect(duplicateScore(draft, { ...draft })).toBe(EXACT_SCORE)
  })

  it("matches a total one cent apart", () => {
    const score = duplicateScore(draft, { ...draft, total: 7262 })
    expect(score).toBeGreaterThan(0)
    expect(score).toBeLessThan(EXACT_SCORE)
    expect(duplicateScore(draft, { ...draft, total: 7260 })).toBeGreaterThan(0)
  })

  it("does not match a total two cents apart", () => {
    expect(duplicateScore(draft, { ...draft, total: 7263 })).toBe(0)
  })

  it("matches one day either side, not two", () => {
    expect(duplicateScore(draft, { ...draft, issuedAt: day("2025-04-11") })).toBeGreaterThan(0)
    expect(duplicateScore(draft, { ...draft, issuedAt: day("2025-04-13") })).toBeGreaterThan(0)
    expect(duplicateScore(draft, { ...draft, issuedAt: day("2025-04-14") })).toBe(0)
    expect(duplicateScore(draft, { ...draft, issuedAt: day("2025-04-10") })).toBe(0)
  })

  it("matches across a month end", () => {
    const endOfMonth = { ...draft, issuedAt: day("2025-04-30") }
    expect(duplicateScore(endOfMonth, { ...draft, issuedAt: day("2025-05-01") })).toBeGreaterThan(0)
  })

  it("does not match a different merchant with the same total and date", () => {
    expect(duplicateScore(draft, { ...draft, merchant: "Countdown Johnsonville" })).toBe(0)
  })

  it("matches a merchant sharing one of its first two words", () => {
    expect(duplicateScore(draft, { ...draft, merchant: "New World" })).toBeGreaterThan(0)
    expect(duplicateScore(draft, { ...draft, merchant: "World Foods" })).toBeGreaterThan(0)
    // only the first two words count
    expect(duplicateScore(draft, { ...draft, merchant: "Moore Wilson Thorndon" })).toBe(0)
  })

  it("does not let a stop word make two stores overlap", () => {
    const warehouse = { ...draft, merchant: "The Warehouse" }
    expect(duplicateScore(warehouse, { ...draft, merchant: "The Coffee Club" })).toBe(0)
  })

  it("matches when either merchant is empty", () => {
    expect(duplicateScore({ ...draft, merchant: "" }, draft)).toBeGreaterThan(0)
    expect(duplicateScore(draft, { ...draft, merchant: null })).toBeGreaterThan(0)
  })

  it("never matches a different currency", () => {
    expect(duplicateScore(draft, { ...draft, currencyCode: "AUD" })).toBe(0)
    expect(duplicateScore(draft, { ...draft, currencyCode: "AUD", total: 7262 })).toBe(0)
    expect(duplicateScore(draft, { ...draft, currencyCode: "nzd" })).toBe(EXACT_SCORE)
  })

  it("never matches without a total or a date on either side", () => {
    expect(duplicateScore(draft, { ...draft, total: null })).toBe(0)
    expect(duplicateScore(draft, { ...draft, issuedAt: null })).toBe(0)
    expect(duplicateScore({ ...draft, issuedAt: new Date("nope") }, draft)).toBe(0)
  })

  it("scores a closer pair higher", () => {
    const sameDayOffByCent = duplicateScore(draft, { ...draft, total: 7262 })
    const nextDayOffByCent = duplicateScore(draft, { ...draft, total: 7262, issuedAt: day("2025-04-13") })
    expect(sameDayOffByCent).toBeGreaterThan(nextDayOffByCent)
  })
})

describe("rankCandidates", () => {
  const rows = [
    { id: "far", ...draft, total: 7262, issuedAt: day("2025-04-13") },
    { id: "unrelated", ...draft, merchant: "Countdown" },
    { id: "exact", ...draft },
    { id: "close", ...draft, total: 7262 },
  ]

  it("orders by score and drops rows that do not match", () => {
    expect(rankCandidates(draft, rows).map((candidate) => candidate.row.id)).toEqual(["exact", "close", "far"])
    expect(rankCandidates(draft, rows)[0].exact).toBe(true)
    expect(rankCandidates(draft, rows)[1].exact).toBe(false)
  })

  it("excludes the transaction being saved", () => {
    expect(rankCandidates(draft, rows, "exact").map((candidate) => candidate.row.id)).toEqual(["close", "far"])
  })

  it("breaks ties by id so the order is stable", () => {
    const tied = [
      { id: "b", ...draft },
      { id: "a", ...draft },
    ]
    expect(rankCandidates(draft, tied).map((candidate) => candidate.row.id)).toEqual(["a", "b"])
  })

  it("returns nothing for no rows", () => {
    expect(rankCandidates(draft, [])).toEqual([])
  })
})

describe("buildDuplicateCheck", () => {
  it("returns null when nothing matches", () => {
    expect(buildDuplicateCheck(draft, 3, [{ id: "x", ...draft, currencyCode: "AUD", itemsCount: 1 }])).toBeNull()
  })

  it("summarises the draft and the ranked matches", () => {
    const check = buildDuplicateCheck(draft, 3, [
      { id: "close", ...draft, total: 7262, itemsCount: 0 },
      { id: "exact", ...draft, itemsCount: 12 },
    ])
    expect(check?.draft).toEqual({
      id: null,
      merchant: "New World Thorndon",
      issuedAt: "2025-04-12",
      total: 7261,
      currencyCode: "NZD",
      itemsCount: 3,
      exact: false,
    })
    expect(check?.matches.map((match) => [match.id, match.exact, match.itemsCount])).toEqual([
      ["exact", true, 12],
      ["close", false, 0],
    ])
  })

  it("keeps at most five matches", () => {
    const rows = Array.from({ length: 8 }, (_, index) => ({ id: `t${index}`, ...draft, itemsCount: 0 }))
    expect(buildDuplicateCheck(draft, 0, rows)?.matches).toHaveLength(5)
  })
})

describe("toDuplicateSummary", () => {
  it("shows the Auckland day and blanks empty text", () => {
    expect(
      toDuplicateSummary(
        { merchant: " ", total: null, currencyCode: "", issuedAt: new Date("2025-04-12T13:00:00Z") },
        0
      )
    ).toEqual({
      id: null,
      merchant: null,
      issuedAt: "2025-04-13",
      total: null,
      currencyCode: null,
      itemsCount: 0,
      exact: false,
    })
  })
})
