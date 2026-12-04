import { describe, expect, it } from "vitest"
import {
  BACKUP_MAX_FILE_BYTES,
  backupMetadata,
  CORE_BACKUP_TABLES,
  incompleteBackupError,
  LEGACY_SQLITE_ENTRY,
  missingBackupTables,
  OMITTED_FILES_COUNTER,
  omittedFileCount,
  omittedFilesCounters,
  requiredBackupTables,
  tableExportFailedMessage,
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

describe("requiredBackupTables", () => {
  it("requires every table the archive's metadata lists", () => {
    const metadata = backupMetadata("1.0", [...CORE_BACKUP_TABLES, "reports.json"], [])
    expect(requiredBackupTables(JSON.parse(JSON.stringify(metadata)))).toEqual(
      new Set([...CORE_BACKUP_TABLES, "reports.json"])
    )
  })

  it("does not require a table added after the archive was made", () => {
    const required = requiredBackupTables({ version: "1.0", models: CORE_BACKUP_TABLES })
    expect(required.has("transactions.json")).toBe(true)
    expect(required.has("reports.json")).toBe(false)
  })

  it("requires the core tables of an archive without usable metadata", () => {
    for (const metadata of [null, "x", { version: "1.0" }, { version: "1.0", models: "settings.json" }]) {
      expect(requiredBackupTables(metadata)).toEqual(new Set(CORE_BACKUP_TABLES))
    }
    expect(CORE_BACKUP_TABLES).not.toContain("reports.json")
  })

  it("still requires the core tables when metadata.models is empty", () => {
    expect(requiredBackupTables({ version: "1.0", models: [] })).toEqual(new Set(CORE_BACKUP_TABLES))
  })

  it("still requires the core tables when metadata.models is truncated", () => {
    expect(requiredBackupTables({ version: "1.0", models: ["settings.json", "files.json"] })).toEqual(
      new Set(CORE_BACKUP_TABLES)
    )
  })

  it("adds a declared later table to the core ones", () => {
    expect(requiredBackupTables({ version: "1.0", models: ["reports.json"] })).toEqual(
      new Set([...CORE_BACKUP_TABLES, "reports.json"])
    )
  })

  it("ignores entries of metadata.models that are not file names", () => {
    expect(requiredBackupTables({ models: ["files.json", 3, null] })).toEqual(new Set(CORE_BACKUP_TABLES))
  })
})

describe("incompleteBackupError", () => {
  const known = [...CORE_BACKUP_TABLES, "reports.json"]
  const entriesFor = (tables: string[]) => [
    "data/metadata.json",
    ...tables.map((table) => `data/${table}`),
    "data/uploads/a.pdf",
  ]

  it("accepts an archive holding every core table", () => {
    expect(incompleteBackupError(entriesFor(CORE_BACKUP_TABLES), { models: CORE_BACKUP_TABLES }, known)).toBeNull()
    expect(incompleteBackupError(entriesFor(CORE_BACKUP_TABLES), null, known)).toBeNull()
  })

  it("leaves reports.json optional for an archive that does not declare it", () => {
    expect(missingBackupTables(entriesFor(CORE_BACKUP_TABLES), { models: [] }, known)).toEqual([])
  })

  it("requires reports.json when the archive declares it", () => {
    const metadata = { models: [...CORE_BACKUP_TABLES, "reports.json"] }
    expect(missingBackupTables(entriesFor(CORE_BACKUP_TABLES), metadata, known)).toEqual(["reports.json"])
    expect(incompleteBackupError(entriesFor(CORE_BACKUP_TABLES), metadata, known)).toBe(
      "This backup is incomplete: data/reports.json missing. Nothing was changed."
    )
  })

  it("names every missing core table even when metadata.models is truncated", () => {
    const present = CORE_BACKUP_TABLES.filter((table) => table !== "files.json" && table !== "transactions.json")
    expect(incompleteBackupError(entriesFor(present), { models: ["settings.json"] }, known)).toBe(
      "This backup is incomplete: data/files.json, data/transactions.json missing. Nothing was changed."
    )
  })

  it("does not require a declared table this version does not restore", () => {
    const metadata = { models: [...CORE_BACKUP_TABLES, "invoices.json"] }
    expect(incompleteBackupError(entriesFor(CORE_BACKUP_TABLES), metadata, known)).toBeNull()
  })

  describe("ai_usage.json", () => {
    const withUsage = [...known, "ai_usage.json"]
    const olderTables = [...CORE_BACKUP_TABLES, "reports.json"]

    it("is not a core table", () => {
      expect(CORE_BACKUP_TABLES).not.toContain("ai_usage.json")
    })

    it("lets an archive made before AI usage was recorded restore as before", () => {
      expect(incompleteBackupError(entriesFor(olderTables), { models: olderTables }, withUsage)).toBeNull()
      expect(incompleteBackupError(entriesFor(CORE_BACKUP_TABLES), null, withUsage)).toBeNull()
    })

    it("is listed in a new archive's metadata.models and then required", () => {
      const metadata = JSON.parse(JSON.stringify(backupMetadata("1.0", withUsage, [])))
      expect(metadata.models).toContain("ai_usage.json")
      expect(incompleteBackupError(entriesFor(withUsage), metadata, withUsage)).toBeNull()
      expect(incompleteBackupError(entriesFor(olderTables), metadata, withUsage)).toBe(
        "This backup is incomplete: data/ai_usage.json missing. Nothing was changed."
      )
    })
  })

  it("rejects the old sqlite archive format", () => {
    const error = incompleteBackupError([LEGACY_SQLITE_ENTRY, "data/uploads/a.pdf"], null, known)
    expect(error).toContain("not supported")
    expect(error).toContain("Nothing was changed.")
  })

  it("reports an archive with no tables and no sqlite file as incomplete", () => {
    expect(incompleteBackupError(["data/uploads/a.pdf"], null, known)).toContain("This backup is incomplete:")
  })
})

describe("tableExportFailedMessage", () => {
  it("names the table and says no archive was made", () => {
    expect(tableExportFailedMessage("reports.json")).toContain("reports.json")
    expect(tableExportFailedMessage("reports.json")).toContain("no archive was created")
  })
})
