import path from "path"
import { locateStoredFile, StoredFileLocation } from "@/lib/files/stored-path"

export const BACKUP_UPLOADS_FOLDER = "data/uploads"

// always "/" in the archive, so an export made on Windows restores anywhere
export function uploadEntryName(
  uploadsDirectory: string,
  filePath: string,
  platformPath: path.PlatformPath = path
): string {
  return platformPath.relative(uploadsDirectory, filePath).split(platformPath.sep).join("/")
}

// the row keeps "/" whatever the restoring platform, so a database restored on Windows still works on Linux
export function restoredFilePath(storedPath: string): string {
  return path.posix.normalize(storedPath.replace(/\\/g, "/").replace(/^.*\/uploads\//, "")).replace(/^\/+/, "")
}

// checks the path the restore will store, so a row the guard refuses is never inserted
export function locateRestoredFile(
  uploadsDirectory: string,
  archivedPath: string,
  platformPath: path.PlatformPath = path
): StoredFileLocation {
  return locateStoredFile(uploadsDirectory, restoredFilePath(String(archivedPath ?? "")), platformPath)
}

// older Windows exports wrote names like "data/uploads/\unsorted\a.pdf", so restore tries that spelling second
export function uploadEntryCandidates(relativePath: string): string[] {
  const posix = path.posix.normalize(relativePath.replace(/\\/g, "/")).replace(/^\/+/, "")
  return [path.posix.join(BACKUP_UPLOADS_FOLDER, posix), `${BACKUP_UPLOADS_FOLDER}/\\${posix.replace(/\//g, "\\")}`]
}
