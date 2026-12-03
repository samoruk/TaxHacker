import { describe, expect, it } from "vitest"
import { REPORT_TITLE_MAX_LENGTH } from "@/lib/reports/html"
import {
  batchDuplicateResult,
  checkReportUpload,
  classifyUpload,
  isValidReportPath,
  mergeUploadResults,
  REPORT_MAX_BYTES,
  reportFilePath,
  reportTitleInput,
  reportUploadOutcome,
} from "@/lib/reports/upload"

const ID = "3f2a8c1e-9b4d-4e7a-8c21-5d6f7a8b9c0d"

describe("checkReportUpload", () => {
  it("accepts .html and .htm in any case", () => {
    expect(checkReportUpload({ name: "plan.html", size: 1200 })).toEqual({ ok: true })
    expect(checkReportUpload({ name: "OLD.HTM", size: 1 })).toEqual({ ok: true })
    expect(checkReportUpload({ name: "max.html", size: REPORT_MAX_BYTES })).toEqual({ ok: true })
  })

  it("rejects other extensions", () => {
    for (const name of ["plan.pdf", "plan.html.txt", "plan", "html", ".html", "plan.xhtml"]) {
      const check = checkReportUpload({ name, size: 10 })
      expect(check.ok, name).toBe(false)
      if (!check.ok) expect(check.reason).toMatch(/\.html/)
    }
  })

  it("rejects a file over 20 MB", () => {
    const check = checkReportUpload({ name: "big.html", size: REPORT_MAX_BYTES + 1 })
    expect(check).toEqual({ ok: false, reason: "The file is larger than 20 MB" })
  })

  it("rejects an empty file", () => {
    expect(checkReportUpload({ name: "empty.html", size: 0 })).toEqual({ ok: false, reason: "The file is empty" })
  })
})

describe("reportFilePath", () => {
  it("builds the plain and the stamped path", () => {
    expect(reportFilePath(ID)).toBe(`reports/${ID}.html`)
    expect(reportFilePath(ID, 1733313600000)).toBe(`reports/${ID}.1733313600000.html`)
  })
})

describe("isValidReportPath", () => {
  it("accepts the plain and stamped paths it builds", () => {
    expect(isValidReportPath(reportFilePath(ID))).toBe(true)
    expect(isValidReportPath(reportFilePath(ID, 1733313600000))).toBe(true)
  })

  it("rejects traversal, backslashes, absolute paths and other shapes", () => {
    const bad = [
      `reports/../${ID}.html`,
      `reports/${ID}/../../x.html`,
      `reports\\${ID}.html`,
      `/reports/${ID}.html`,
      `C:/reports/${ID}.html`,
      `reports/${ID}.htm`,
      `reports/${ID}.html.js`,
      `reports/${ID}.abc.html`,
      `other/${ID}.html`,
      "reports/not-a-uuid.html",
      `reports/${ID}.html\n`,
      `Reports/${ID}.html`,
      `REPORTS/${ID}.html`,
      `reports/${ID}.HTML`,
      `reports/${ID}.1733313600000.Html`,
      "",
    ]
    for (const value of bad) expect(isValidReportPath(value), value).toBe(false)
  })

  it("accepts the uuid in either hex case", () => {
    expect(isValidReportPath(`reports/${ID.toUpperCase()}.html`)).toBe(true)
  })

  it("rejects non-strings", () => {
    expect(isValidReportPath(null)).toBe(false)
    expect(isValidReportPath(undefined)).toBe(false)
    expect(isValidReportPath(42)).toBe(false)
  })
})

const OTHER = "9c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f"
const OK = { ok: true } as const
const ON_DISK = { id: ID, fileOnDisk: true }

describe("classifyUpload", () => {
  it("stores a new file", () => {
    expect(classifyUpload(OK, null)).toEqual({ kind: "store" })
    expect(classifyUpload(OK, null, ON_DISK)).toEqual({ kind: "store" })
  })

  it("reports a duplicate on upload", () => {
    expect(classifyUpload(OK, { id: OTHER })).toEqual({ kind: "duplicate", existingId: OTHER })
  })

  it("treats the report's own current file on replace as unchanged", () => {
    expect(classifyUpload(OK, { id: ID }, ON_DISK)).toEqual({ kind: "unchanged" })
  })

  it("stores the report's own bytes again when its file is missing on disk, so the replace restores it", () => {
    expect(classifyUpload(OK, { id: ID }, { id: ID, fileOnDisk: false })).toEqual({ kind: "store" })
  })

  it("reports a duplicate of another report on replace", () => {
    expect(classifyUpload(OK, { id: OTHER }, ON_DISK)).toEqual({ kind: "duplicate", existingId: OTHER })
    expect(classifyUpload(OK, { id: OTHER }, { id: ID, fileOnDisk: false })).toEqual({
      kind: "duplicate",
      existingId: OTHER,
    })
  })

  it("rejects a failed check before looking at the owner", () => {
    const check = checkReportUpload({ name: "plan.pdf", size: 10 })
    expect(classifyUpload(check, { id: OTHER })).toEqual({
      kind: "rejected",
      reason: "Only .html and .htm files can be uploaded",
    })
    expect(classifyUpload(check, null, ON_DISK).kind).toBe("rejected")
  })
})

describe("batchDuplicateResult", () => {
  it("points a later copy at the report the first copy added", () => {
    expect(batchDuplicateResult("copy.html", { name: "a.html", status: "added", id: ID })).toEqual({
      name: "copy.html",
      status: "duplicate",
      existingId: ID,
    })
  })

  it("points a later copy at the report the first copy duplicated", () => {
    expect(batchDuplicateResult("copy.html", { name: "a.html", status: "duplicate", existingId: OTHER })).toEqual({
      name: "copy.html",
      status: "duplicate",
      existingId: OTHER,
    })
  })

  it("rejects a later copy for the reason the first copy was rejected", () => {
    expect(batchDuplicateResult("copy.html", { name: "a.html", status: "rejected", reason: "No space" })).toEqual({
      name: "copy.html",
      status: "rejected",
      reason: "No space",
    })
  })
})

describe("reportUploadOutcome", () => {
  it("succeeds when at least one file was added", () => {
    expect(
      reportUploadOutcome([
        { name: "a.html", status: "added", id: ID },
        { name: "b.pdf", status: "rejected", reason: "Only .html and .htm files can be uploaded" },
      ])
    ).toEqual({ success: true, error: null })
  })

  it("refuses a batch where nothing new was stored, naming each file", () => {
    expect(
      reportUploadOutcome([
        { name: "a.html", status: "duplicate", existingId: ID },
        { name: "b.pdf", status: "rejected", reason: "The file is empty" },
      ])
    ).toEqual({ success: false, error: "a.html: already in Reports; b.pdf: The file is empty" })
  })

  it("refuses an empty batch", () => {
    expect(reportUploadOutcome([])).toEqual({ success: false, error: "No files to upload" })
  })
})

describe("reportTitleInput", () => {
  it("trims and collapses whitespace", () => {
    expect(reportTitleInput("  Tax \n plan\t2025 ")).toBe("Tax plan 2025")
  })

  it("refuses empty, blank and non-string input", () => {
    expect(reportTitleInput("")).toBeNull()
    expect(reportTitleInput("   ")).toBeNull()
    expect(reportTitleInput(null)).toBeNull()
    expect(reportTitleInput(42)).toBeNull()
  })

  it("drops NUL, which postgres refuses in text", () => {
    expect(reportTitleInput("Tax\u0000 plan\u0000")).toBe("Tax plan")
    expect(reportTitleInput("\u0000")).toBeNull()
  })

  it("caps the length without splitting a surrogate pair", () => {
    expect(reportTitleInput("a".repeat(500))).toHaveLength(REPORT_TITLE_MAX_LENGTH)
    expect(reportTitleInput(`${"a".repeat(REPORT_TITLE_MAX_LENGTH - 1)}😀`)).toHaveLength(REPORT_TITLE_MAX_LENGTH - 1)
  })
})

describe("mergeUploadResults", () => {
  it("keeps local refusals in place and fills the rest with the server results in order", () => {
    const merged = mergeUploadResults(
      ["a.html", { name: "b.pdf", status: "rejected", reason: "Only .html and .htm files can be uploaded" }, "c.html"],
      [
        { name: "a.html", status: "added", id: ID },
        { name: "c.html", status: "duplicate", existingId: ID },
      ],
      "Upload failed"
    )
    expect(merged.map((result) => result.name)).toEqual(["a.html", "b.pdf", "c.html"])
    expect(merged.map((result) => result.status)).toEqual(["added", "rejected", "duplicate"])
  })

  it("answers the fallback when the server returned fewer results", () => {
    const merged = mergeUploadResults(["a.html", "b.html"], [{ name: "a.html", status: "added", id: ID }], "Failed")
    expect(merged).toEqual([
      { name: "a.html", status: "added", id: ID },
      { name: "b.html", status: "rejected", reason: "Failed" },
    ])
  })

  it("needs no server results when every file was refused locally", () => {
    const local = [{ name: "x.txt", status: "rejected" as const, reason: "nope" }]
    expect(mergeUploadResults(local, [], "Upload failed")).toEqual(local)
  })
})
