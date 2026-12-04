import { describe, expect, it } from "vitest"
import {
  applyIssuedAtChecks,
  checkIssuedAt,
  isFutureDay,
  isTooOld,
  mergeUncertain,
  normalizeIssuedAt,
  parseDateOrder,
} from "@/lib/dates/check-issued-at"

// noon in Auckland on 2025-04-12 (NZST, UTC+12)
const UPLOADED = new Date("2025-04-12T00:00:00Z")

describe("checkIssuedAt", () => {
  it("accepts a plausible date", () => {
    expect(checkIssuedAt("2025-04-10", UPLOADED, "DMY")).toEqual([])
    expect(checkIssuedAt("2025-04-13", UPLOADED, "DMY")).toEqual([])
  })

  it("flags an impossible calendar date and keeps the raw text", () => {
    const reasons = checkIssuedAt("2025-04-31", UPLOADED, "DMY")
    expect(reasons).toHaveLength(1)
    expect(reasons[0]).toContain('"2025-04-31"')
  })

  it("flags text that is not an ISO date", () => {
    expect(checkIssuedAt("05/04/2025", UPLOADED, "DMY")[0]).toContain('"05/04/2025"')
    expect(checkIssuedAt("2025-4-5", UPLOADED, "DMY")).toHaveLength(1)
  })

  it("flags a future date without a swap when the swap does not fit", () => {
    const reasons = checkIssuedAt("2025-04-20", UPLOADED, "DMY")
    expect(reasons).toHaveLength(1)
    expect(reasons[0]).toContain("after the upload date 2025-04-12")
  })

  it("flags a date more than three years old", () => {
    const reasons = checkIssuedAt("2022-04-11", UPLOADED, "DMY")
    expect(reasons).toEqual(["date 2022-04-11 is more than 3 years before the upload date"])
    expect(checkIssuedAt("2022-04-12", UPLOADED, "DMY")).toEqual([])
  })

  it("suggests a swap when the swapped date is clearly more plausible", () => {
    // receipt 11/04/2025 read month first
    const reasons = checkIssuedAt("2025-11-04", UPLOADED, "DMY")
    expect(reasons).toHaveLength(2)
    expect(reasons[1]).toContain("2025-04-11")
    expect(reasons[1]).toContain("DD/MM/YYYY")

    // 66 days back, the swapped date lands nine days before the upload
    const swapBack = checkIssuedAt("2025-01-03", new Date("2025-03-10T00:00:00Z"), "MDY")
    expect(swapBack).toHaveLength(1)
    expect(swapBack[0]).toContain("2025-03-01")
    expect(swapBack[0]).toContain("MM/DD/YYYY")
  })

  it("does not suggest a swap when the swapped date is not more plausible", () => {
    // 2025-12-01 swapped is 2025-01-12, three months before the upload
    const reasons = checkIssuedAt("2025-12-01", UPLOADED, "DMY")
    expect(reasons).toHaveLength(1)
    expect(reasons[0]).not.toContain("swapped")

    // a plausible date is never swapped even when the swap would also fit
    expect(checkIssuedAt("2025-04-03", UPLOADED, "DMY")).toEqual([])
  })

  it("never swaps a day above 12", () => {
    // 13/04 cannot be month 13
    const reasons = checkIssuedAt("2024-04-13", UPLOADED, "DMY")
    expect(reasons.some((reason) => reason.includes("swapped"))).toBe(false)
  })

  it("ignores empty values", () => {
    expect(checkIssuedAt("", UPLOADED, "DMY")).toEqual([])
    expect(checkIssuedAt("  ", UPLOADED, "DMY")).toEqual([])
    expect(checkIssuedAt(null, UPLOADED, "DMY")).toEqual([])
    expect(checkIssuedAt(undefined, UPLOADED, "DMY")).toEqual([])
  })

  it("uses the Auckland calendar day of the upload", () => {
    // 2025-04-12T12:30Z is 00:30 on 13 April in Auckland, so 14 April is only one day ahead
    const lateUtc = new Date("2025-04-12T12:30:00Z")
    expect(checkIssuedAt("2025-04-14", lateUtc, "DMY")).toEqual([])
    expect(checkIssuedAt("2025-04-15", lateUtc, "DMY")).toHaveLength(1)

    // 2025-04-12T11:30Z is still 23:30 on 12 April in Auckland
    const earlyUtc = new Date("2025-04-12T11:30:00Z")
    expect(checkIssuedAt("2025-04-14", earlyUtc, "DMY")).toHaveLength(1)
  })
})

describe("isFutureDay and isTooOld", () => {
  // added at 12:30 UTC on 30 Nov, which is already 1 Dec in Auckland
  const added = new Date("2026-11-30T12:30:00Z")
  const day = (iso: string) => new Date(`${iso}T00:00:00Z`)

  it("flags a date more than a day after the Auckland day it was added", () => {
    expect(isFutureDay(day("2026-12-02"), added)).toBe(false)
    expect(isFutureDay(day("2026-12-03"), added)).toBe(true)
    expect(isFutureDay(day("2026-11-01"), added)).toBe(false)
  })

  it("flags a date more than 3 years before the day it was added", () => {
    expect(isTooOld(day("2023-12-01"), added)).toBe(false)
    expect(isTooOld(day("2023-11-30"), added)).toBe(true)
    expect(isTooOld(day("2026-12-10"), added)).toBe(false)
  })

  it("matches checkIssuedAt for the same reference", () => {
    expect(checkIssuedAt("2026-12-03", added, "DMY")[0]).toContain("after the upload date")
    expect(checkIssuedAt("2023-11-30", added, "DMY")).toContain(
      "date 2023-11-30 is more than 3 years before the upload date"
    )
  })

  it("never flags an invalid date", () => {
    const invalid = new Date("not a date")
    expect(isFutureDay(invalid, added)).toBe(false)
    expect(isTooOld(invalid, added)).toBe(false)
    expect(isFutureDay(day("2030-01-01"), invalid)).toBe(false)
  })
})

describe("parseDateOrder", () => {
  it("defaults to DMY for missing or unknown values", () => {
    expect(parseDateOrder(undefined)).toBe("DMY")
    expect(parseDateOrder("")).toBe("DMY")
    expect(parseDateOrder("dmy")).toBe("DMY")
    expect(parseDateOrder("MDY")).toBe("MDY")
    expect(parseDateOrder("YMD")).toBe("YMD")
  })
})

describe("mergeUncertain", () => {
  it("adds a new entry when the field is not flagged yet", () => {
    const existing = [{ field: "total", reason: "smudged" }]
    expect(mergeUncertain(existing, "issuedAt", ["future"])).toEqual([
      { field: "total", reason: "smudged" },
      { field: "issuedAt", reason: "future" },
    ])
    expect(existing).toHaveLength(1)
  })

  it("merges into an existing entry without duplicates", () => {
    const existing = [{ field: "issuedAt", reason: "cut off; future" }]
    expect(mergeUncertain(existing, "issuedAt", ["future", "swapped", "swapped"])).toEqual([
      { field: "issuedAt", reason: "cut off; future; swapped" },
    ])
    expect(existing[0].reason).toBe("cut off; future")
  })

  it("handles a missing list and no reasons", () => {
    expect(mergeUncertain(undefined, "issuedAt", [])).toEqual([])
    expect(mergeUncertain(undefined, "issuedAt", ["a", "a"])).toEqual([{ field: "issuedAt", reason: "a" }])
    const existing = [{ field: "issuedAt", reason: "cut off" }]
    expect(mergeUncertain(existing, "issuedAt", [])).toEqual(existing)
  })

  it("collapses repeated entries for the same field into the first one", () => {
    const existing = [
      { field: "issuedAt", reason: "cut off" },
      { field: "total", reason: "smudged" },
      { field: "issuedAt", reason: "faded; cut off" },
    ]
    expect(mergeUncertain(existing, "issuedAt", ["future", "faded"])).toEqual([
      { field: "issuedAt", reason: "cut off; faded; future" },
      { field: "total", reason: "smudged" },
    ])
    expect(mergeUncertain(existing, "issuedAt", [])).toEqual([
      { field: "issuedAt", reason: "cut off; faded" },
      { field: "total", reason: "smudged" },
    ])
    expect(existing).toHaveLength(3)
  })
})

describe("normalizeIssuedAt", () => {
  it("trims a valid ISO date to bare YYYY-MM-DD", () => {
    expect(normalizeIssuedAt(" 2025-04-10 ")).toBe("2025-04-10")
    expect(normalizeIssuedAt("2025-04-10\n")).toBe("2025-04-10")
    expect(normalizeIssuedAt("2025-04-10")).toBe("2025-04-10")
  })

  it("empties a datetime, invalid text or a non-string value", () => {
    expect(normalizeIssuedAt(" 2025-04-31 ")).toBe("")
    expect(normalizeIssuedAt("05/04/2025")).toBe("")
    expect(normalizeIssuedAt("2025-04-10T10:00:00Z")).toBe("")
    expect(normalizeIssuedAt(20250410)).toBe("")
  })

  it("keeps a missing value missing", () => {
    expect(normalizeIssuedAt(null)).toBeNull()
    expect(normalizeIssuedAt(undefined)).toBeUndefined()
  })
})

describe("applyIssuedAtChecks", () => {
  const options = { eligible: true, uploadedAt: UPLOADED, order: "DMY" as const }

  it("puts only a validated date into the draft and quotes the raw value in the flag", () => {
    const datetime = applyIssuedAtChecks({ issuedAt: "2025-04-10T10:00:00Z", total: 100 }, options)
    expect(datetime.issuedAt).toBe("")
    expect(datetime.total).toBe(100)
    expect(datetime._uncertain_fields).toEqual([
      { field: "issuedAt", reason: 'not a real YYYY-MM-DD date: "2025-04-10T10:00:00Z"' },
    ])

    const invalid = applyIssuedAtChecks({ issuedAt: "2025-04-31" }, options)
    expect(invalid.issuedAt).toBe("")
    expect(invalid._uncertain_fields?.[0].reason).toContain('"2025-04-31"')

    const valid = applyIssuedAtChecks({ issuedAt: " 2025-04-10 " }, options)
    expect(valid).toEqual({ issuedAt: "2025-04-10" })
  })

  it("collapses the model's repeated flags even when the checker adds no reason", () => {
    const output = applyIssuedAtChecks(
      {
        issuedAt: "2025-04-10",
        _uncertain_fields: [
          { field: "issuedAt", reason: "faded" },
          { field: "total", reason: "smudged" },
          { field: "issuedAt", reason: "cut off" },
        ],
      },
      options
    )
    expect(output._uncertain_fields).toEqual([
      { field: "issuedAt", reason: "faded; cut off" },
      { field: "total", reason: "smudged" },
    ])
  })

  it("normalises but does not flag when issuedAt is not an uncertain field", () => {
    const flags = [
      { field: "issuedAt", reason: "faded" },
      { field: "issuedAt", reason: "cut off" },
    ]
    const output = applyIssuedAtChecks(
      { issuedAt: "2025-04-31", _uncertain_fields: flags },
      { ...options, eligible: false }
    )
    expect(output).toEqual({ issuedAt: "", _uncertain_fields: flags })
  })

  it("leaves an output without issuedAt or flags alone and does not mutate the input", () => {
    const input = { total: 100 }
    expect(applyIssuedAtChecks(input, options)).toEqual({ total: 100 })
    const withDate = { issuedAt: "2025-04-31" }
    applyIssuedAtChecks(withDate, options)
    expect(withDate.issuedAt).toBe("2025-04-31")
  })
})
