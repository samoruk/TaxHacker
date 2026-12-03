import path from "path"
import { describe, expect, it } from "vitest"
import {
  locateRestoredFile,
  restoredFilePath,
  uploadEntryCandidates,
  uploadEntryName,
} from "@/lib/backups/upload-entries"

describe("uploadEntryName", () => {
  it("names a Windows upload with forward slashes", () => {
    const name = uploadEntryName(
      "D:\\app\\uploads\\me@x.com",
      "D:\\app\\uploads\\me@x.com\\reports\\a.html",
      path.win32
    )
    expect(name).toBe("reports/a.html")
  })

  it("names a Linux upload relative to the user's folder", () => {
    const name = uploadEntryName("/app/uploads/me@x.com", "/app/uploads/me@x.com/unsorted/b c.pdf", path.posix)
    expect(name).toBe("unsorted/b c.pdf")
  })

  it("ignores a trailing slash on the directory", () => {
    expect(uploadEntryName("/app/uploads/me@x.com/", "/app/uploads/me@x.com/a.pdf", path.posix)).toBe("a.pdf")
  })
})

describe("restoredFilePath", () => {
  it("keeps a posix path as it is", () => {
    expect(restoredFilePath("2025/04/a.jpg")).toBe("2025/04/a.jpg")
  })

  it("turns a Windows path into a posix one", () => {
    expect(restoredFilePath("2025\\04\\a.jpg")).toBe("2025/04/a.jpg")
  })

  it("drops an absolute uploads prefix from older rows", () => {
    expect(restoredFilePath("/app/data/uploads/me@x.com/unsorted/a.pdf")).toBe("me@x.com/unsorted/a.pdf")
    expect(restoredFilePath("D:\\app\\data\\uploads\\2025\\a.pdf")).toBe("2025/a.pdf")
  })

  it("drops leading slashes and dot segments, and leaves a traversal for the caller's guard", () => {
    expect(restoredFilePath("/2025/./a.jpg")).toBe("2025/a.jpg")
    expect(restoredFilePath("../outside.jpg")).toBe("../outside.jpg")
  })
})

describe("locateRestoredFile", () => {
  const POSIX_DIR = "/app/uploads/me@x.com"
  const WIN_DIR = "D:\\app\\uploads\\me@x.com"

  it("places an archived attachment inside the user's folder", () => {
    expect(locateRestoredFile(POSIX_DIR, "/app/data/uploads/2025/04/a.jpg", path.posix)).toEqual({
      ok: true,
      fullPath: "/app/uploads/me@x.com/2025/04/a.jpg",
    })
    expect(locateRestoredFile(WIN_DIR, "unsorted\\b.pdf", path.win32)).toEqual({
      ok: true,
      fullPath: "D:\\app\\uploads\\me@x.com\\unsorted\\b.pdf",
    })
  })

  it("refuses a traversal before the row is inserted", () => {
    expect(locateRestoredFile(POSIX_DIR, "../other@x.com/a.jpg", path.posix)).toEqual({ ok: false, reason: "outside" })
    expect(locateRestoredFile(WIN_DIR, "..\\..\\win.ini", path.win32)).toEqual({ ok: false, reason: "outside" })
  })

  it("refuses the reports subtree, also behind an absolute uploads prefix", () => {
    const reserved = { ok: false, reason: "reserved" }
    expect(locateRestoredFile(POSIX_DIR, "reports/a.html", path.posix)).toEqual(reserved)
    expect(locateRestoredFile(POSIX_DIR, "/old/uploads/reports/a.html", path.posix)).toEqual(reserved)
    expect(locateRestoredFile(WIN_DIR, "C:\\old\\uploads\\Reports\\a.html", path.win32)).toEqual(reserved)
  })

  it("refuses an empty or missing path", () => {
    expect(locateRestoredFile(POSIX_DIR, "", path.posix).ok).toBe(false)
    expect(locateRestoredFile(POSIX_DIR, undefined as unknown as string, path.posix).ok).toBe(false)
  })
})

describe("uploadEntryCandidates", () => {
  it("looks up the posix entry first, then the name older Windows exports wrote", () => {
    expect(uploadEntryCandidates("unsorted/a.pdf")).toEqual([
      "data/uploads/unsorted/a.pdf",
      "data/uploads/\\unsorted\\a.pdf",
    ])
  })

  it("treats a stored Windows path like a posix one", () => {
    expect(uploadEntryCandidates("2025\\01\\tx\\a.pdf")).toEqual(uploadEntryCandidates("2025/01/tx/a.pdf"))
  })

  it("drops leading slashes and dot segments", () => {
    expect(uploadEntryCandidates("/reports/./x.html")[0]).toBe("data/uploads/reports/x.html")
  })
})
