import { describe, expect, it } from "vitest"
import { checkReportUpload, isValidReportPath, REPORT_MAX_BYTES, reportFilePath } from "@/lib/reports/upload"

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
      "",
    ]
    for (const value of bad) expect(isValidReportPath(value), value).toBe(false)
  })

  it("rejects non-strings", () => {
    expect(isValidReportPath(null)).toBe(false)
    expect(isValidReportPath(undefined)).toBe(false)
    expect(isValidReportPath(42)).toBe(false)
  })
})
