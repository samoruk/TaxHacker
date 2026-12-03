import { describe, expect, it } from "vitest"
import { reportFromBackupRow, reportToBackupRow, StoredReport } from "@/lib/reports/backup-rows"

const ID = "3f2a8c1e-9b4d-4e7a-8c21-5d6f7a8b9c0d"
const OTHER_ID = "0b1c2d3e-4f50-4a6b-8c7d-9e0f1a2b3c4d"
const HASH = "a".repeat(64)

const REPORT: StoredReport & { searchText: string } = {
  id: ID,
  title: "Tax plan",
  filename: "tax-plan.html",
  path: `reports/${ID}.html`,
  size: 1234,
  contentHash: HASH,
  tags: ["tax", "2025"],
  searchText: "a long body",
  createdAt: new Date("2025-04-10T01:02:03.000Z"),
  updatedAt: new Date("2025-05-01T00:00:00.000Z"),
}

// the archive path: JSON on export, then JSON.parse; the reports entry skips preprocessRowData
function throughArchive(row: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(row))
}

function restore(overrides: Record<string, unknown>) {
  return reportFromBackupRow(throughArchive({ ...reportToBackupRow(REPORT), ...overrides }))
}

describe("reportToBackupRow", () => {
  it("leaves the search text out of the archive", () => {
    const row = reportToBackupRow(REPORT)
    expect(row).not.toHaveProperty("searchText")
    expect(row).toMatchObject({ id: ID, path: REPORT.path, tags: ["tax", "2025"], contentHash: HASH })
  })
})

describe("reportFromBackupRow", () => {
  it("round-trips a report through the archive", () => {
    expect(reportFromBackupRow(throughArchive(reportToBackupRow(REPORT)))).toEqual({
      id: ID,
      title: "Tax plan",
      filename: "tax-plan.html",
      path: `reports/${ID}.html`,
      size: 1234,
      contentHash: `missing-${ID}`,
      tags: ["tax", "2025"],
      searchText: "",
      createdAt: new Date("2025-04-10T01:02:03.000Z"),
      updatedAt: new Date("2025-05-01T00:00:00.000Z"),
    })
  })

  it("keeps a stamped path of a replaced file", () => {
    expect(restore({ path: `reports/${ID}.1733313600000.html` })?.path).toBe(`reports/${ID}.1733313600000.html`)
  })

  it("restores a numeric-looking title and filename as text", () => {
    const report = restore({ title: "2025", filename: "2025" })
    expect(report?.title).toBe("2025")
    expect(report?.filename).toBe("2025")
  })

  it("restores a title that looked like JSON", () => {
    expect(restore({ title: "[1,2]" })?.title).toBe("[1,2]")
  })

  it("restores a title that looked like a date exactly as archived", () => {
    expect(restore({ title: "2025-01-02T03:04:05Z" })?.title).toBe("2025-01-02T03:04:05Z")
  })

  it("keeps text fields as their raw archived strings", () => {
    expect(restore({ title: "00123", filename: "00123.html" })).toMatchObject({
      title: "00123",
      filename: "00123.html",
    })
    expect(restore({ title: "null", filename: "null" })).toMatchObject({ title: "null", filename: "null" })
    expect(restore({ title: "1e3" })?.title).toBe("1e3")
  })

  it("still reads a title or filename stored as a number in a hand-edited archive", () => {
    expect(restore({ title: 2025, filename: 7 })).toMatchObject({ title: "2025", filename: "7" })
  })

  it("falls back to the filename when the title is empty or missing", () => {
    expect(restore({ title: "" })?.title).toBe("tax-plan")
    expect(restore({ title: undefined })?.title).toBe("tax-plan")
    expect(restore({ title: null, filename: null })).toMatchObject({ title: "report", filename: "report.html" })
  })

  it("normalises tags and accepts them missing or as a single string", () => {
    expect(restore({ tags: null })?.tags).toEqual([])
    expect(restore({ tags: [] })?.tags).toEqual([])
    expect(restore({ tags: undefined })?.tags).toEqual([])
    expect(restore({ tags: [" Tax ", "TAX", 2025, null] })?.tags).toEqual(["tax", "2025"])
    expect(restore({ tags: "a, B" })?.tags).toEqual(["a", "b"])
  })

  it("drops NUL from a hand-edited archive's title, filename and tags", () => {
    expect(restore({ title: "Tax\u0000 plan", filename: "a\u0000.html", tags: ["t\u0000ax"] })).toMatchObject({
      title: "Tax plan",
      filename: "a.html",
      tags: ["tax"],
    })
  })

  it("turns a Windows path into a posix one", () => {
    expect(restore({ path: `reports\\${ID}.html` })?.path).toBe(`reports/${ID}.html`)
  })

  it("drops a path outside the report's own files", () => {
    for (const bad of [
      `../reports/${ID}.html`,
      `/reports/${ID}.html`,
      `unsorted/${ID}.html`,
      `reports/${OTHER_ID}.html`,
      `reports/${ID}.pdf`,
      "reports/..\\..\\x.html",
      "",
      null,
      42,
    ]) {
      expect(restore({ path: bad })?.path, String(bad)).toBeNull()
    }
  })

  it("skips a row without a valid id", () => {
    expect(restore({ id: undefined })).toBeNull()
    expect(restore({ id: "" })).toBeNull()
    expect(restore({ id: "not-a-uuid" })).toBeNull()
    expect(reportFromBackupRow({})).toBeNull()
  })

  it("never keeps an archived hash, even a well-formed one, before the bytes are verified", () => {
    expect(restore({})?.contentHash).toBe(`missing-${ID}`)
    expect(restore({ contentHash: "B".repeat(64) })?.contentHash).toBe(`missing-${ID}`)
  })

  it("repairs a missing or malformed size and hash", () => {
    const report = restore({ size: "abc", contentHash: null })
    expect(report?.size).toBe(0)
    expect(report?.contentHash).toBe(`missing-${ID}`)
    expect(restore({ size: -5, contentHash: "zz" })).toMatchObject({ size: 0, contentHash: `missing-${ID}` })
    expect(restore({ size: "2048" })?.size).toBe(2048)
  })

  it("leaves bad dates to the database default", () => {
    const report = restore({ createdAt: "yesterday", updatedAt: null })
    expect(report?.createdAt).toBeUndefined()
    expect(report?.updatedAt).toBeUndefined()
  })
})
