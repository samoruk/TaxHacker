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
