import path from "path"
import { describe, expect, it } from "vitest"
import { locateStoredFile } from "@/lib/files/stored-path"

const POSIX_DIR = "/app/uploads/me@x.com"
const WIN_DIR = "D:\\app\\uploads\\me@x.com"

describe("locateStoredFile", () => {
  it("resolves a normal attachment path inside the user's folder", () => {
    expect(locateStoredFile(POSIX_DIR, "2025/04/a.jpg", path.posix)).toEqual({
      ok: true,
      fullPath: "/app/uploads/me@x.com/2025/04/a.jpg",
    })
    expect(locateStoredFile(WIN_DIR, "unsorted/b.pdf", path.win32)).toEqual({
      ok: true,
      fullPath: "D:\\app\\uploads\\me@x.com\\unsorted\\b.pdf",
    })
  })

  it("refuses a sibling folder that shares the user's folder as a prefix", () => {
    expect(locateStoredFile(POSIX_DIR, "../me@x.com.evil/a.jpg", path.posix)).toEqual({ ok: false, reason: "outside" })
    expect(locateStoredFile(WIN_DIR, "..\\me@x.comX\\a.jpg", path.win32)).toEqual({ ok: false, reason: "outside" })
  })

  it("refuses traversal, absolute paths and the folder itself", () => {
    expect(locateStoredFile(POSIX_DIR, "../../etc/passwd", path.posix).ok).toBe(false)
    expect(locateStoredFile(POSIX_DIR, "/etc/passwd", path.posix).ok).toBe(false)
    expect(locateStoredFile(WIN_DIR, "C:\\Windows\\win.ini", path.win32).ok).toBe(false)
    expect(locateStoredFile(POSIX_DIR, "", path.posix).ok).toBe(false)
    expect(locateStoredFile(POSIX_DIR, ".", path.posix).ok).toBe(false)
  })

  it("refuses the reports subtree, however it is spelled", () => {
    const reserved = { ok: false, reason: "reserved" }
    expect(locateStoredFile(POSIX_DIR, "reports/3f2a.html", path.posix)).toEqual(reserved)
    expect(locateStoredFile(POSIX_DIR, "unsorted/../reports/3f2a.html", path.posix)).toEqual(reserved)
    expect(locateStoredFile(POSIX_DIR, "Reports/3f2a.html", path.posix)).toEqual(reserved)
    expect(locateStoredFile(WIN_DIR, "reports/3f2a.html", path.win32)).toEqual(reserved)
    expect(locateStoredFile(WIN_DIR, "REPORTS. \\3f2a.html", path.win32)).toEqual(reserved)
  })

  it("allows a folder or file that only starts with reports", () => {
    expect(locateStoredFile(POSIX_DIR, "reports-2025/a.pdf", path.posix).ok).toBe(true)
    expect(locateStoredFile(POSIX_DIR, "2025/reports/a.pdf", path.posix).ok).toBe(true)
  })
})
