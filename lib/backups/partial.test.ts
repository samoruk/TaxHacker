import { describe, expect, it } from "vitest"
import { isPartialRestore, RestoreProblems, restoreHeading } from "@/lib/backups/partial"

const COMPLETE: RestoreProblems = {
  tables: [
    { inserted: 3, failed: 0, unreadable: false },
    { inserted: 0, failed: 0, unreadable: false },
  ],
  omittedFiles: 0,
  rejectedFiles: 0,
  reports: { restored: 2, notRestored: 0, unconfirmed: 0, missing: 0, tooLarge: 0 },
  rebuildFailed: false,
}

const reports = (counts: Partial<RestoreProblems["reports"]>) => ({
  ...COMPLETE,
  reports: { ...COMPLETE.reports, ...counts },
})

describe("isPartialRestore", () => {
  it("is complete when everything was restored, also with empty tables", () => {
    expect(isPartialRestore(COMPLETE)).toBe(false)
    expect(isPartialRestore({ ...COMPLETE, tables: [] })).toBe(false)
  })

  it("is partial when a table had failed rows or could not be read", () => {
    expect(isPartialRestore({ ...COMPLETE, tables: [{ inserted: 4, failed: 1, unreadable: false }] })).toBe(true)
    expect(isPartialRestore({ ...COMPLETE, tables: [{ inserted: 0, failed: 0, unreadable: true }] })).toBe(true)
  })

  it("is partial when the backup left files out or file rows were rejected", () => {
    expect(isPartialRestore({ ...COMPLETE, omittedFiles: 1 })).toBe(true)
    expect(isPartialRestore({ ...COMPLETE, rejectedFiles: 1 })).toBe(true)
  })

  it("is partial when any report was not restored or not confirmed", () => {
    expect(isPartialRestore(reports({ notRestored: 1 }))).toBe(true)
    expect(isPartialRestore(reports({ unconfirmed: 1 }))).toBe(true)
    expect(isPartialRestore(reports({ missing: 1 }))).toBe(true)
    expect(isPartialRestore(reports({ tooLarge: 1 }))).toBe(true)
  })

  it("is partial when the item data rebuild failed", () => {
    expect(isPartialRestore({ ...COMPLETE, rebuildFailed: true })).toBe(true)
  })
})

describe("restoreHeading", () => {
  it("says the restore had problems only when it was partial", () => {
    expect(restoreHeading(false)).toBe("Backup restored successfully")
    expect(restoreHeading(true)).toBe("Backup restored with problems — see the counts below")
  })
})
