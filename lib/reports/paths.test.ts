import path from "path"
import { describe, expect, it } from "vitest"
import { resolveReportPath } from "@/lib/reports/paths"
import { reportFilePath } from "@/lib/reports/upload"

const ID = "3f2a8c1e-9b4d-4e7a-8c21-5d6f7a8b9c0d"
const REPORTS = path.resolve("uploads", "me@example.com", "reports")

describe("resolveReportPath", () => {
  it("resolves the plain and stamped paths inside the reports directory", () => {
    expect(resolveReportPath(REPORTS, reportFilePath(ID))).toBe(path.join(REPORTS, `${ID}.html`))
    expect(resolveReportPath(REPORTS, reportFilePath(ID, 1733313600000))).toBe(
      path.join(REPORTS, `${ID}.1733313600000.html`)
    )
  })

  it("accepts a relative reports directory", () => {
    expect(resolveReportPath(path.join("uploads", "x", "reports"), reportFilePath(ID))).toBe(
      path.resolve("uploads", "x", "reports", `${ID}.html`)
    )
  })

  it("refuses anything outside the whitelist", () => {
    for (const value of [`reports/../${ID}.html`, `/etc/${ID}.html`, `reports\\${ID}.html`, "", null, 42]) {
      expect(resolveReportPath(REPORTS, value), String(value)).toBeNull()
    }
  })
})
