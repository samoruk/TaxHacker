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

// an archive without usable metadata.models predates it or was hand-edited, so only the core tables are required
export function requiredBackupTables(metadata: unknown): Set<string> {
  const models = metadata && typeof metadata === "object" ? (metadata as { models?: unknown }).models : undefined
  if (!Array.isArray(models)) return new Set(CORE_BACKUP_TABLES)
  return new Set(models.filter((model): model is string => typeof model === "string"))
}
