export const BACKUP_MAX_FILE_BYTES = 64 * 1024 * 1024

// size is null when the file could not even be stat'ed; archives made before reasons existed have none
export type OmittedFile = { path: string; size: number | null; reason?: "too-large" | "unreadable" }

export type BackupMetadata = {
  version: string
  timestamp: string
  models: string[]
  omittedFiles: OmittedFile[]
}

export const OMITTED_FILES_COUNTER = "Files left out of this backup, too large or unreadable (the backup is partial)"

export function backupMetadata(
  version: string,
  models: string[],
  omittedFiles: OmittedFile[],
  now: Date = new Date()
): BackupMetadata {
  return { version, timestamp: now.toISOString(), models, omittedFiles }
}

// archives made before omittedFiles existed, or a hand-edited metadata.json, count as complete
export function omittedFileCount(metadata: unknown): number {
  if (!metadata || typeof metadata !== "object") return 0
  const omitted = (metadata as { omittedFiles?: unknown }).omittedFiles
  return Array.isArray(omitted) ? omitted.length : 0
}

export function omittedFilesCounters(metadata: unknown): Record<string, number> {
  const count = omittedFileCount(metadata)
  return count > 0 ? { [OMITTED_FILES_COUNTER]: count } : {}
}

export function tableExportFailedMessage(filename: string): string {
  return `Backup failed: the ${filename} table could not be exported, so no archive was created. See the server log.`
}

// tables every archive has held since the first format; later ones, like reports.json, are absent from older ones
export const CORE_BACKUP_TABLES = [
  "settings.json",
  "currencies.json",
  "categories.json",
  "projects.json",
  "fields.json",
  "files.json",
  "transactions.json",
]

// a truncated or empty metadata.models cannot waive a core table; it only adds later tables such as reports.json
export function requiredBackupTables(metadata: unknown): Set<string> {
  const models = metadata && typeof metadata === "object" ? (metadata as { models?: unknown }).models : undefined
  const declared = Array.isArray(models) ? models.filter((model): model is string => typeof model === "string") : []
  return new Set([...CORE_BACKUP_TABLES, ...declared])
}

export const LEGACY_SQLITE_ENTRY = "data/database.sqlite"

// knownTables limits the check to tables this version restores, so a newer archive's extra table never blocks it
export function missingBackupTables(entryNames: string[], metadata: unknown, knownTables: string[]): string[] {
  const entries = new Set(entryNames)
  const required = requiredBackupTables(metadata)
  return knownTables.filter((table) => required.has(table) && !entries.has(`data/${table}`))
}

// null when the archive holds every required table; the restore must not remove any data otherwise
export function incompleteBackupError(entryNames: string[], metadata: unknown, knownTables: string[]): string | null {
  const missing = missingBackupTables(entryNames, metadata, knownTables)
  if (missing.length === 0) return null
  const hasAnyTable = knownTables.some((table) => entryNames.includes(`data/${table}`))
  if (!hasAnyTable && entryNames.includes(LEGACY_SQLITE_ENTRY)) {
    return `This backup uses the old format (${LEGACY_SQLITE_ENTRY} with no table files), which is not supported. Nothing was changed.`
  }
  return `This backup is incomplete: ${missing.map((table) => `data/${table}`).join(", ")} missing. Nothing was changed.`
}
