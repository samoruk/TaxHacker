import { describe, expect, it } from "vitest"
import {
  placeholderReportHash,
  REPORT_FILES_MISSING_COUNTER,
  reportRestoreCounters,
  REPORTS_NOT_RESTORED_COUNTER,
  REPORTS_RESTORED_COUNTER,
  restoreClaimOutcome,
} from "@/lib/reports/restore"

const ID = "3f2a8c1e-9b4d-4e7a-8c21-5d6f7a8b9c0d"
const EXPECTED = { path: `reports/${ID}.html`, contentHash: "a".repeat(64) }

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

  it("accepts an uncertain error only when the row already carries the new hash at that path", () => {
    expect(restoreClaimOutcome({ kind: "failed", code: null, row: EXPECTED }, EXPECTED)).toBe("restored")
    expect(restoreClaimOutcome({ kind: "failed", code: "P2024", row: EXPECTED }, EXPECTED)).toBe("restored")
  })

  it("removes the file when an uncertain error leaves the row unproven", () => {
    const placeholder = { path: EXPECTED.path, contentHash: placeholderReportHash(ID) }
    expect(restoreClaimOutcome({ kind: "failed", code: null, row: placeholder }, EXPECTED)).toBe("not-restored")
    expect(
      restoreClaimOutcome({ kind: "failed", code: null, row: { ...EXPECTED, path: `reports/${ID}.1.html` } }, EXPECTED)
    ).toBe("not-restored")
    expect(restoreClaimOutcome({ kind: "failed", code: null, row: null }, EXPECTED)).toBe("not-restored")
    expect(restoreClaimOutcome({ kind: "failed", code: null, row: undefined }, EXPECTED)).toBe("not-restored")
  })
})

describe("reportRestoreCounters", () => {
  it("always shows restored and not restored, missing files only when there are some", () => {
    expect(reportRestoreCounters({ restored: 2, notRestored: 0, missing: 0 })).toEqual({
      [REPORTS_RESTORED_COUNTER]: 2,
      [REPORTS_NOT_RESTORED_COUNTER]: 0,
    })
    expect(reportRestoreCounters({ restored: 1, notRestored: 1, missing: 3 })).toEqual({
      [REPORTS_RESTORED_COUNTER]: 1,
      [REPORTS_NOT_RESTORED_COUNTER]: 1,
      [REPORT_FILES_MISSING_COUNTER]: 3,
    })
  })
})
