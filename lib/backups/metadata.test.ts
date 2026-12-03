import { describe, expect, it } from "vitest"
import {
  BACKUP_MAX_FILE_BYTES,
  backupMetadata,
  OMITTED_FILES_COUNTER,
  omittedFileCount,
  omittedFilesCounters,
} from "@/lib/backups/metadata"

describe("backupMetadata", () => {
  it("records every skipped file with its size and reason", () => {
    const omitted = [
      { path: "2025/01/big.pdf", size: 70_000_000, reason: "too-large" as const },
      { path: "2025/01/locked.pdf", size: 1200, reason: "unreadable" as const },
      { path: "2025/01/gone.pdf", size: null, reason: "unreadable" as const },
    ]
    const metadata = backupMetadata("1.0", ["files.json"], omitted, new Date("2026-12-04T10:00:00Z"))
    expect(metadata).toEqual({
      version: "1.0",
      timestamp: "2026-12-04T10:00:00.000Z",
      models: ["files.json"],
      omittedFiles: omitted,
    })
    expect(omittedFilesCounters(JSON.parse(JSON.stringify(metadata)))).toEqual({ [OMITTED_FILES_COUNTER]: 3 })
  })

  it("puts the per-file limit at 64 MB", () => {
    expect(BACKUP_MAX_FILE_BYTES).toBe(64 * 1024 * 1024)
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
