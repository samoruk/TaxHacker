import { describe, expect, it } from "vitest"
import { replacementPath, settleReplace } from "@/lib/reports/replace"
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
