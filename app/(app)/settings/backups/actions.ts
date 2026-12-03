"use server"

import { ActionState } from "@/lib/actions"
import { getCurrentUser } from "@/lib/auth"
import { prisma } from "@/lib/db"
import { omittedFilesCounters } from "@/lib/backups/metadata"
import { restoredFilePath, uploadEntryCandidates } from "@/lib/backups/upload-entries"
import { getUserReportsDirectory, getUserUploadsDirectory } from "@/lib/files"
import { sha256Hex } from "@/lib/files/hash"
import { locateStoredFile } from "@/lib/files/stored-path"
import { ItemRebuildResult, rebuildCounters } from "@/lib/items/rebuild"
import { extractSearchText } from "@/lib/reports/html"
import { resolveReportPath } from "@/lib/reports/paths"
import { isDefiniteRejection } from "@/lib/reports/replace"
import {
  ReportRestoreCounts,
  reportRestoreCounters,
  RestoreClaim,
  restoreClaimOutcome,
  RestoreOutcome,
} from "@/lib/reports/restore"
import { MODEL_BACKUP, modelFromJSON } from "@/models/backups"
import { rebuildItemData } from "@/models/transaction-items"
import { Prisma, User } from "@prisma/client"
import fs from "fs/promises"
import JSZip from "jszip"
import { revalidatePath } from "next/cache"
import path from "path"

const SUPPORTED_BACKUP_VERSIONS = ["1.0"]
const REMOVE_EXISTING_DATA = true
const MAX_BACKUP_SIZE = 256 * 1024 * 1024 // 256MB

type BackupRestoreResult = {
  counters: Record<string, number>
}

export async function restoreBackupAction(
  _prevState: ActionState<BackupRestoreResult> | null,
  formData: FormData
): Promise<ActionState<BackupRestoreResult>> {
  const user = await getCurrentUser()
  const userUploadsDirectory = await getUserUploadsDirectory(user)
  const file = formData.get("file") as File

  if (!file || file.size === 0) {
    return { success: false, error: "No file provided" }
  }

  if (file.size > MAX_BACKUP_SIZE) {
    return { success: false, error: `Backup file too large. Maximum size is ${MAX_BACKUP_SIZE / 1024 / 1024}MB` }
  }

  // Read zip archive
  let zip: JSZip
  try {
    const fileBuffer = await file.arrayBuffer()
    const fileData = Buffer.from(fileBuffer)
    zip = await JSZip.loadAsync(fileData)
  } catch (error) {
    return { success: false, error: "Bad zip archive: " + (error as Error).message }
  }

  // Check metadata and start restoring
  try {
    let metadata: unknown = null
    const metadataFile = zip.file("data/metadata.json")
    if (metadataFile) {
      const metadataContent = await metadataFile.async("string")
      try {
        const parsed = JSON.parse(metadataContent)
        if (!parsed.version || !SUPPORTED_BACKUP_VERSIONS.includes(parsed.version)) {
          return {
            success: false,
            error: `Incompatible backup version: ${
              parsed.version || "unknown"
            }. Supported versions: ${SUPPORTED_BACKUP_VERSIONS.join(", ")}`,
          }
        }
        metadata = parsed
        console.log(`Restoring backup version ${parsed.version} created at ${parsed.timestamp}`)
      } catch (error) {
        console.warn("Could not parse backup metadata:", error)
      }
    } else {
      console.warn("No metadata found in backup, assuming legacy format")
    }

    // Remove existing data
    if (REMOVE_EXISTING_DATA) {
      await cleanupUserTables(user.id)
      await fs.rm(userUploadsDirectory, { recursive: true, force: true })
    }

    const counters: Record<string, number> = { ...omittedFilesCounters(metadata) }

    // Restore tables
    for (const backup of MODEL_BACKUP) {
      try {
        const jsonFile = zip.file(`data/${backup.filename}`)
        if (jsonFile) {
          const jsonContent = await jsonFile.async("string")
          const restoredCount = await modelFromJSON(user.id, backup, jsonContent)
          console.log(`Restored ${restoredCount} records from ${backup.filename}`)
          counters[backup.filename] = restoredCount
        }
      } catch (error) {
        console.error(`Error restoring model from ${backup.filename}:`, error)
      }
    }

    // Restore files
    try {
      let restoredFilesCount = 0
      let rejectedFilesCount = 0
      const files = await prisma.file.findMany({
        where: {
          userId: user.id,
        },
      })

      const userUploadsDirectory = await getUserUploadsDirectory(user)

      for (const file of files) {
        const filePathWithoutPrefix = restoredFilePath(file.path)
        const location = locateStoredFile(userUploadsDirectory, filePathWithoutPrefix)
        if (!location.ok) {
          // a row left in place could later read or delete what it points at, e.g. a report file
          console.error(`Rejected file ${file.path} from backup (${location.reason} path)`)
          rejectedFilesCount++
          await prisma.file.delete({ where: { id: file.id } }).catch((error) => {
            console.error(`Error removing rejected file row ${file.id}:`, error)
          })
          continue
        }

        const zipFile = findUploadEntry(zip, filePathWithoutPrefix)
        if (!zipFile) {
          console.log(`File ${file.path} not found in backup`)
          continue
        }

        const fileContents = await zipFile.async("nodebuffer")
        const fullFilePath = location.fullPath

        try {
          await fs.mkdir(path.dirname(fullFilePath), { recursive: true })
          await fs.writeFile(fullFilePath, fileContents)
          restoredFilesCount++
        } catch (error) {
          console.error(`Error writing file ${fullFilePath}:`, error)
          continue
        }

        await prisma.file.update({
          where: { id: file.id },
          data: {
            path: filePathWithoutPrefix,
          },
        })
      }
      counters["Uploaded attachments"] = restoredFilesCount
      if (rejectedFilesCount > 0)
        counters["Attachments rejected (path outside the attachments area)"] = rejectedFilesCount
    } catch (error) {
      console.error("Error restoring uploaded files:", error)
      return {
        success: false,
        error: `Error restoring uploaded files: ${error instanceof Error ? error.message : String(error)}`,
      }
    }

    try {
      Object.assign(counters, reportRestoreCounters(await restoreReportFiles(user, zip)))
    } catch (error) {
      console.error("Error restoring report files:", error)
      return {
        success: false,
        error: `Error restoring report files: ${error instanceof Error ? error.message : String(error)}`,
      }
    }

    // runs after the attachment bytes are on disk, so file hashes can be computed; old archives get their item rows here
    try {
      Object.assign(counters, rebuildCounters(await rebuildItemData(user)))
    } catch (error) {
      console.error("Error rebuilding item data after restore:", error)
      counters["Item data rebuild failed, run it again from this page"] = 0
    }

    return { success: true, data: { counters } }
  } catch (error) {
    console.error("Error restoring from backup:", error)
    return {
      success: false,
      error: `Error restoring from backup: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

export async function rebuildItemDataAction(): Promise<ActionState<ItemRebuildResult> | null> {
  const user = await getCurrentUser()
  try {
    const result = await rebuildItemData(user)
    revalidatePath("/transactions")
    return { success: true, data: result }
  } catch (error) {
    console.error("Error rebuilding item data:", error)
    return {
      success: false,
      error: `Error rebuilding item data: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

function findUploadEntry(zip: JSZip, relativePath: string): JSZip.JSZipObject | null {
  for (const name of uploadEntryCandidates(relativePath)) {
    const entry = zip.file(name)
    if (entry) return entry
  }
  return null
}

// a report whose file is not in the archive keeps its row and shows the "file missing" state
async function restoreReportFiles(user: User, zip: JSZip): Promise<ReportRestoreCounts> {
  const reports = await prisma.report.findMany({
    where: { userId: user.id },
    select: { id: true, path: true, updatedAt: true },
  })
  const reportsDirectory = await getUserReportsDirectory(user)

  const counts: ReportRestoreCounts = { restored: 0, notRestored: 0, missing: 0 }
  for (const report of reports) {
    const fullPath = resolveReportPath(reportsDirectory, report.path)
    const zipFile = fullPath ? findUploadEntry(zip, report.path) : null
    if (!fullPath || !zipFile) {
      console.log(`Report file ${report.path} not found in backup`)
      counts.missing++
      continue
    }
    const outcome = await restoreReportFile(user.id, report, fullPath, zipFile)
    if (outcome === "restored") counts.restored++
    else counts.notRestored++
  }
  return counts
}

type RestoringReport = { id: string; path: string; updatedAt: Date }

async function restoreReportFile(
  userId: string,
  report: RestoringReport,
  fullPath: string,
  zipFile: JSZip.JSZipObject
): Promise<RestoreOutcome> {
  let bytes: Buffer
  try {
    bytes = await zipFile.async("nodebuffer")
  } catch (error) {
    console.error(`Error reading report file ${report.path} from backup:`, error)
    return "not-restored"
  }

  const contentHash = sha256Hex(bytes)
  if (!(await createRestoredFile(fullPath, bytes))) return "not-restored"

  const claim = await claimRestoredReport(userId, report, {
    size: bytes.length,
    contentHash,
    searchText: extractSearchText(bytes.toString("utf8")),
  })
  const outcome = restoreClaimOutcome(claim, { path: report.path, contentHash })
  if (outcome === "not-restored") {
    console.warn(`Report ${report.id} not restored, its content is already restored for another report or it changed`)
    await removeRestoredFile(fullPath)
  }
  return outcome
}

// "wx" never takes over a file this restore did not write, so removing it on failure is always safe
async function createRestoredFile(fullPath: string, bytes: Buffer): Promise<boolean> {
  let handle: fs.FileHandle
  try {
    await fs.mkdir(path.dirname(fullPath), { recursive: true })
    handle = await fs.open(fullPath, "wx")
  } catch (error) {
    console.error(`Error creating report file ${fullPath}:`, error)
    return false
  }
  try {
    await handle.writeFile(bytes)
    await handle.close()
    return true
  } catch (error) {
    console.error(`Error writing report file ${fullPath}:`, error)
    await handle.close().catch(() => undefined)
    await removeRestoredFile(fullPath)
    return false
  }
}

async function removeRestoredFile(fullPath: string): Promise<void> {
  try {
    await fs.unlink(fullPath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.error(`Error removing ${fullPath}:`, error)
  }
}

async function claimRestoredReport(
  userId: string,
  report: RestoringReport,
  data: { size: number; contentHash: string; searchText: string }
): Promise<RestoreClaim> {
  try {
    const { count } = await prisma.report.updateMany({
      where: { id: report.id, userId, path: report.path },
      // the rebuild of derived fields is not an edit, so the archived change time survives
      data: { ...data, updatedAt: report.updatedAt },
    })
    return { kind: "updated", count }
  } catch (error) {
    console.error(`Error claiming restored report ${report.id}:`, error)
    const code = error instanceof Prisma.PrismaClientKnownRequestError ? error.code : null
    if (isDefiniteRejection(code)) return { kind: "failed", code, row: undefined }
    try {
      const row = await prisma.report.findFirst({
        where: { id: report.id, userId },
        select: { path: true, contentHash: true },
      })
      return { kind: "failed", code, row }
    } catch (readError) {
      console.error(`Error checking restored report ${report.id}:`, readError)
      return { kind: "failed", code, row: undefined }
    }
  }
}

async function cleanupUserTables(userId: string) {
  // Delete in reverse order to handle foreign key constraints
  for (const { model } of [...MODEL_BACKUP].reverse()) {
    try {
      await model.deleteMany({ where: { userId } })
    } catch (error) {
      console.error(`Error clearing table:`, error)
    }
  }
}
