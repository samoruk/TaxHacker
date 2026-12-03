import { describe, expect, it } from "vitest"
import {
  committedAfterError,
  deleteOutcomeAfterError,
  failedWriteOutcome,
  isDefiniteRejection,
  leftoverError,
  replacementPath,
  settleReplace,
} from "@/lib/reports/replace"
import { isValidReportPath } from "@/lib/reports/upload"

const ID = "3f2a8c1e-9b4d-4e7a-8c21-5d6f7a8b9c0d"
const OLD = `reports/${ID}.html`
const NEW = `reports/${ID}.1733313600000123456.html`

describe("replacementPath", () => {
  it("appends a zero-padded random tail to the stamp and stays inside the whitelist", () => {
    const value = replacementPath(ID, 1733313600000, 42)
    expect(value).toBe(`reports/${ID}.1733313600000000042.html`)
    expect(isValidReportPath(value)).toBe(true)
  })

  it("gives two replaces of the same millisecond different paths when the random tails differ", () => {
    expect(replacementPath(ID, 1733313600000, 1)).not.toBe(replacementPath(ID, 1733313600000, 2))
  })

  it("keeps only digits for odd inputs", () => {
    for (const value of [
      replacementPath(ID, 1.5, 0.9),
      replacementPath(ID, -10, -7),
      replacementPath(ID, 1733313600000, 123456789),
    ]) {
      expect(isValidReportPath(value), value).toBe(true)
    }
    expect(replacementPath(ID, 1733313600000, 123456789)).toBe(`reports/${ID}.1733313600000456789.html`)
  })
})

describe("settleReplace", () => {
  it("removes the old file only when this attempt's conditional update won", () => {
    expect(settleReplace("replaced", { oldPath: OLD, newPath: NEW })).toEqual({ remove: OLD, error: null })
  })

  it("never removes the file the row now points at", () => {
    expect(settleReplace("replaced", { oldPath: NEW, newPath: NEW })).toEqual({ remove: null, error: null })
  })

  it("removes only its own new file when another replace moved the row first", () => {
    const settlement = settleReplace("stale", { oldPath: OLD, newPath: NEW })
    expect(settlement.remove).toBe(NEW)
    expect(settlement.error).toMatch(/changed meanwhile/)
  })

  it("removes only its own new file when the hash belongs to another report", () => {
    expect(settleReplace("duplicate", { oldPath: OLD, newPath: NEW })).toEqual({
      remove: NEW,
      error: "Another report already has this file",
    })
  })

  it("removes only its own new file when the update failed", () => {
    expect(settleReplace("failed", { oldPath: OLD, newPath: NEW })).toEqual({
      remove: NEW,
      error: "Failed to replace the report file",
    })
  })
})

describe("settleReplace after an unconfirmed update", () => {
  it("keeps both files when nobody can tell which one the row points at", () => {
    const settlement = settleReplace("unknown", { oldPath: OLD, newPath: NEW })
    expect(settlement.remove).toBeNull()
    expect(settlement.error).toMatch(/could not confirm/i)
  })
})

describe("committedAfterError", () => {
  it("treats a row that points at the new file as committed", () => {
    expect(committedAfterError({ path: NEW }, NEW)).toBe(true)
  })

  it("treats a row still on the old file, or a missing row, as not committed", () => {
    expect(committedAfterError({ path: OLD }, NEW)).toBe(false)
    expect(committedAfterError(null, NEW)).toBe(false)
    expect(committedAfterError(undefined, NEW)).toBe(false)
  })
})

describe("isDefiniteRejection", () => {
  it("accepts the validation and constraint codes that guarantee nothing was written", () => {
    for (const code of ["P2000", "P2002", "P2003", "P2004", "P2011", "P2025"]) {
      expect(isDefiniteRejection(code), code).toBe(true)
    }
  })

  it("leaves timeouts, transaction errors, write conflicts, unknown codes and non-Prisma errors uncertain", () => {
    for (const code of [null, "P2024", "P2028", "P2034", "P1001", "P1008", "P2010", "P2027", "P9999"]) {
      expect(isDefiniteRejection(code), String(code)).toBe(false)
    }
  })

  it("leaves codes a result read or decode can raise uncertain", () => {
    for (const code of ["P2005", "P2016", "P2023"]) {
      expect(isDefiniteRejection(code), String(code)).toBe(false)
    }
  })
})

describe("failedWriteOutcome", () => {
  it("settles a rejection code as rejected, whatever the re-read says", () => {
    expect(failedWriteOutcome("P2002", undefined, NEW)).toBe("rejected")
    expect(failedWriteOutcome("P2000", null, NEW)).toBe("rejected")
  })

  it("settles a row that points at the candidate file as committed", () => {
    expect(failedWriteOutcome(null, { path: NEW }, NEW)).toBe("committed")
    expect(failedWriteOutcome("P2028", { path: NEW }, NEW)).toBe("committed")
  })

  it("keeps a negative re-read uncertain, since a commit may not be visible yet", () => {
    expect(failedWriteOutcome(null, null, NEW)).toBe("uncertain")
    expect(failedWriteOutcome(null, { path: OLD }, NEW)).toBe("uncertain")
    expect(failedWriteOutcome("P2024", null, NEW)).toBe("uncertain")
  })

  it("keeps a failed re-read uncertain", () => {
    expect(failedWriteOutcome(null, undefined, NEW)).toBe("uncertain")
  })
})

describe("deleteOutcomeAfterError", () => {
  it("settles a gone row as a committed delete", () => {
    expect(deleteOutcomeAfterError(null, null)).toBe("committed")
    expect(deleteOutcomeAfterError("P2028", null)).toBe("committed")
  })

  it("keeps a row that is still there, or a failed re-read, uncertain", () => {
    expect(deleteOutcomeAfterError(null, { id: ID })).toBe("uncertain")
    expect(deleteOutcomeAfterError(null, undefined)).toBe("uncertain")
  })

  it("settles a rejection code as rejected", () => {
    expect(deleteOutcomeAfterError("P2003", undefined)).toBe("rejected")
  })
})

describe("leftoverError", () => {
  it("keeps the error as it is when the new file was removed", () => {
    expect(leftoverError("Failed to replace the report file", true)).toBe("Failed to replace the report file")
  })

  it("tells the user about a new file that could not be removed", () => {
    expect(leftoverError("Failed to replace the report file", false)).toBe(
      "Failed to replace the report file; a leftover copy of the file could not be removed"
    )
  })
})
