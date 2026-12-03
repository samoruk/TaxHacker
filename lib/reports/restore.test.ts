import { describe, expect, it } from "vitest"
import { REPORT_MAX_BYTES } from "@/lib/reports/upload"
import {
  placeholderReportHash,
  REPORT_FILES_MISSING_COUNTER,
  REPORT_FILES_TOO_LARGE_COUNTER,
  REPORT_RESTORE_TOTAL_MAX_BYTES,
  reportEntryLimit,
  reportRestoreBudget,
  reportRestoreCounters,
  REPORTS_NOT_CONFIRMED_COUNTER,
  REPORTS_NOT_RESTORED_COUNTER,
  REPORTS_RESTORED_COUNTER,
  restoreClaimOutcome,
} from "@/lib/reports/restore"

const ID = "3f2a8c1e-9b4d-4e7a-8c21-5d6f7a8b9c0d"
const EXPECTED = { path: `reports/${ID}.html`, contentHash: "a".repeat(64) }
const NO_COUNTS = { restored: 0, notRestored: 0, unconfirmed: 0, missing: 0, tooLarge: 0 }

describe("placeholderReportHash", () => {
  it("is unique per report and never a sha256", () => {
    expect(placeholderReportHash(ID)).toBe(`missing-${ID}`)
    expect(placeholderReportHash(ID)).not.toMatch(/^[0-9a-f]{64}$/)
  })
})

describe("restoreClaimOutcome", () => {
  it("publishes the file only when the conditional update claimed exactly the row", () => {
    expect(restoreClaimOutcome({ kind: "updated", count: 1 }, EXPECTED)).toBe("restored")
    expect(restoreClaimOutcome({ kind: "updated", count: 0 }, EXPECTED)).toBe("not-restored")
  })

  it("refuses a hash another restored report already owns", () => {
    expect(restoreClaimOutcome({ kind: "failed", code: "P2002", row: undefined }, EXPECTED)).toBe("not-restored")
  })

  it("ignores a re-read after a definite rejection", () => {
    expect(restoreClaimOutcome({ kind: "failed", code: "P2002", row: EXPECTED }, EXPECTED)).toBe("not-restored")
  })

  it("accepts an uncertain error when the row already carries the new hash at that path", () => {
    expect(restoreClaimOutcome({ kind: "failed", code: null, row: EXPECTED }, EXPECTED)).toBe("restored")
    expect(restoreClaimOutcome({ kind: "failed", code: "P2024", row: EXPECTED }, EXPECTED)).toBe("restored")
  })

  it("keeps the file unconfirmed when an uncertain error leaves the row unproven", () => {
    const placeholder = { path: EXPECTED.path, contentHash: placeholderReportHash(ID) }
    const otherPath = { ...EXPECTED, path: `reports/${ID}.1.html` }
    for (const row of [placeholder, otherPath, null, undefined]) {
      expect(restoreClaimOutcome({ kind: "failed", code: null, row }, EXPECTED)).toBe("unconfirmed")
    }
    expect(restoreClaimOutcome({ kind: "failed", code: "P2034", row: placeholder }, EXPECTED)).toBe("unconfirmed")
    expect(restoreClaimOutcome({ kind: "failed", code: "P2024", row: undefined }, EXPECTED)).toBe("unconfirmed")
  })
})

describe("reportRestoreCounters", () => {
  it("always shows restored and not restored, the rest only when there are some", () => {
    expect(reportRestoreCounters({ ...NO_COUNTS, restored: 2 })).toEqual({
      [REPORTS_RESTORED_COUNTER]: 2,
      [REPORTS_NOT_RESTORED_COUNTER]: 0,
    })
    expect(reportRestoreCounters({ restored: 1, notRestored: 1, unconfirmed: 4, missing: 3, tooLarge: 2 })).toEqual({
      [REPORTS_RESTORED_COUNTER]: 1,
      [REPORTS_NOT_RESTORED_COUNTER]: 1,
      [REPORTS_NOT_CONFIRMED_COUNTER]: 4,
      [REPORT_FILES_MISSING_COUNTER]: 3,
      [REPORT_FILES_TOO_LARGE_COUNTER]: 2,
    })
  })
})

describe("reportEntryLimit", () => {
  it("caps one entry at the upload limit", () => {
    expect(reportEntryLimit(REPORT_RESTORE_TOTAL_MAX_BYTES)).toBe(REPORT_MAX_BYTES)
    expect(REPORT_RESTORE_TOTAL_MAX_BYTES).toBeGreaterThan(REPORT_MAX_BYTES)
  })

  it("never grants more than is left of the whole restore", () => {
    expect(reportEntryLimit(1000)).toBe(1000)
    expect(reportEntryLimit(0)).toBe(0)
    expect(reportEntryLimit(-5)).toBe(0)
  })
})

describe("reportRestoreBudget", () => {
  it("starts with the per-entry cap and the whole budget left", () => {
    const budget = reportRestoreBudget()
    expect(budget.exhausted()).toBe(false)
    expect(budget.entryLimit()).toBe(REPORT_MAX_BYTES)
  })

  it("charges every inflated chunk, discarded work included", () => {
    const budget = reportRestoreBudget(1000)
    // an oversized entry inflated 600 bytes before it was dropped
    budget.charge(400)
    budget.charge(200)
    expect(budget.entryLimit()).toBe(400)
    expect(budget.exhausted()).toBe(false)
    budget.charge(400)
    expect(budget.exhausted()).toBe(true)
    expect(budget.entryLimit()).toBe(0)
  })

  it("stays exhausted when the last chunk overshoots", () => {
    const budget = reportRestoreBudget(100)
    budget.charge(150)
    expect(budget.exhausted()).toBe(true)
    expect(budget.entryLimit()).toBe(0)
  })

  it("ignores negative and non-finite charges", () => {
    const budget = reportRestoreBudget(100)
    budget.charge(-50)
    budget.charge(Number.NaN)
    budget.charge(Number.POSITIVE_INFINITY)
    expect(budget.entryLimit()).toBe(100)
  })
})
