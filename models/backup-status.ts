import { BACKUP_STATUS_DIRECTORY_NAME, BackupStatusFiles, readBackupStatus } from "@/lib/backups/read-status"
import { FILE_UPLOAD_PATH } from "@/lib/files"
import path from "path"

// beside uploads rather than inside, so the app's own export never includes it
export const BACKUP_STATUS_PATH = path.join(path.dirname(FILE_UPLOAD_PATH), BACKUP_STATUS_DIRECTORY_NAME)

export function getBackupStatus(): Promise<BackupStatusFiles> {
  return readBackupStatus(BACKUP_STATUS_PATH)
}
