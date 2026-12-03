import { describe, expect, it } from "vitest"
import { backupMetadata, OMITTED_FILES_COUNTER, omittedFileCount, omittedFilesCounters } from "@/lib/backups/metadata"

describe("backupMetadata", () => {
  it("records every skipped file with its size", () => {
    const metadata = backupMetadata(
      "1.0",
      ["files.json"],
      [{ path: "2025/01/big.pdf", size: 70_000_000 }],
      new Date("2026-12-04T10:00:00Z")
    )
    expect(metadata).toEqual({
      version: "1.0",
      timestamp: "2026-12-04T10:00:00.000Z",
      models: ["files.json"],
      omittedFiles: [{ path: "2025/01/big.pdf", size: 70_000_000 }],
    })
  })

  it("survives a JSON round trip", () => {
    const metadata = backupMetadata(
      "1.0",
      [],
      [
        { path: "a", size: 1 },
        { path: "b", size: 2 },
      ]
    )
    expect(omittedFileCount(JSON.parse(JSON.stringify(metadata)))).toBe(2)
  })
})

describe("omittedFileCount", () => {
  it("counts nothing for complete or legacy archives", () => {
    expect(omittedFileCount({ version: "1.0", omittedFiles: [] })).toBe(0)
    expect(omittedFileCount({ version: "1.0" })).toBe(0)
    expect(omittedFileCount(null)).toBe(0)
    expect(omittedFileCount("x")).toBe(0)
    expect(omittedFileCount({ omittedFiles: "3" })).toBe(0)
  })
})

describe("omittedFilesCounters", () => {
  it("warns only when files were left out", () => {
    expect(omittedFilesCounters({ omittedFiles: [{ path: "a", size: 1 }] })).toEqual({ [OMITTED_FILES_COUNTER]: 1 })
    expect(omittedFilesCounters({ omittedFiles: [] })).toEqual({})
  })
})
