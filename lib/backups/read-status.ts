import { readFile } from "fs/promises"
import path from "path"
import { BackupStatus, parseBackupStatus } from "./status"

export const BACKUP_STATUS_DIRECTORY_NAME = "backup-status"

export type BackupStatusFiles = { box: BackupStatus | null; laptop: BackupStatus | null }

async function readStatusFile(file: string, kind: BackupStatus["kind"]): Promise<BackupStatus | null> {
  let json: string
  try {
    json = await readFile(file, "utf-8")
  } catch {
    return null
  }
  const status = parseBackupStatus(json)
  return status?.kind === kind ? status : null
}

export async function readBackupStatus(directory: string): Promise<BackupStatusFiles> {
  const [box, laptop] = await Promise.all([
    readStatusFile(path.join(directory, "box.json"), "box"),
    readStatusFile(path.join(directory, "laptop.json"), "laptop"),
  ])
  return { box, laptop }
}
