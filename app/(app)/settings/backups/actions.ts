"use server"

import { ActionState } from "@/lib/actions"
import { getCurrentUser } from "@/lib/auth"
import { prisma } from "@/lib/db"
import { incompleteBackupError, omittedFileCount, omittedFilesCounters } from "@/lib/backups/metadata"
import { isPartialRestore } from "@/lib/backups/partial"
import { modelRestoreCounters, ModelRestoreResult } from "@/lib/backups/rows"
import { locateRestoredFile, restoredFilePath, uploadEntryCandidates } from "@/lib/backups/upload-entries"
import { readZipEntryBounded } from "@/lib/backups/zip-entry"
import { getUserReportsDirectory, getUserUploadsDirectory } from "@/lib/files"
import { removeOwnFile, writeFileExclusive } from "@/lib/files/exclusive-write"
import { sha256Hex } from "@/lib/files/hash"
import { ItemRebuildPreview, ItemRebuildResult, rebuildCounters } from "@/lib/items/rebuild"
import { decodeReportBytes } from "@/lib/reports/decode"
import { extractSearchText } from "@/lib/reports/html"
import { resolveReportPath } from "@/lib/reports/paths"
import { isDefiniteRejection } from "@/lib/reports/replace"
import {
  reportRestoreBudget,
  ReportRestoreCounts,
  reportRestoreCounters,
  RestoreClaim,
  restoreClaimOutcome,
  RestoreOutcome,
} from "@/lib/reports/restore"
import { MODEL_BACKUP, modelFromJSON } from "@/models/backups"
import { previewItemRebuild, rebuildItemData } from "@/models/transaction-items"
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
  partial: boolean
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

    const entryNames = Object.values(zip.files)
      .filter((entry) => !entry.dir)
      .map((entry) => entry.name)
    const incompleteError = incompleteBackupError(
      entryNames,
      metadata,
      MODEL_BACKUP.map((backup) => backup.filename)
    )
    if (incompleteError) {
      console.error(incompleteError)
      return { success: false, error: incompleteError }
    }

    // Remove existing data
    if (REMOVE_EXISTING_DATA) {
      await cleanupUserTables(user.id)
      await fs.rm(userUploadsDirectory, { recursive: true, force: true })
    }

    const counters: Record<string, number> = { ...omittedFilesCounters(metadata) }

    let rejectedFilesCount = 0
    // a row with an unsafe path is never inserted, so nothing can read or delete what it points at, e.g. a report
    const acceptFileRow = (data: Record<string, unknown>) => {
      const archivedPath = String(data.path ?? "")
      const location = locateRestoredFile(userUploadsDirectory, archivedPath)
      if (location.ok) return true
      console.error(`Rejected file ${archivedPath} from backup (${location.reason} path)`)
      rejectedFilesCount++
      return false
    }

    // Restore tables
    const tableResults: ModelRestoreResult[] = []
    const recordTable = (filename: string, result: ModelRestoreResult) => {
      tableResults.push(result)
      Object.assign(counters, modelRestoreCounters(filename, result))
    }
    for (const backup of MODEL_BACKUP) {
      try {
        const jsonFile = zip.file(`data/${backup.filename}`)
        if (jsonFile) {
          const jsonContent = await jsonFile.async("string")
          const accept = backup.filename === "files.json" ? acceptFileRow : undefined
          const result = await modelFromJSON(user.id, backup, jsonContent, accept)
          console.log(`Restored ${result.inserted} records from ${backup.filename}, ${result.failed} failed`)
          recordTable(backup.filename, result)
        }
      } catch (error) {
        console.error(`Error restoring model from ${backup.filename}:`, error)
        recordTable(backup.filename, { inserted: 0, failed: 0, unreadable: true })
      }
    }

    // Restore files
    try {
      let restoredFilesCount = 0
      const files = await prisma.file.findMany({
        where: {
          userId: user.id,
        },
      })

      for (const file of files) {
        const filePathWithoutPrefix = restoredFilePath(file.path)
        const location = locateRestoredFile(userUploadsDirectory, file.path)
        if (!location.ok) continue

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

    let reportCounts: ReportRestoreCounts
    try {
      reportCounts = await restoreReportFiles(user, zip)
      Object.assign(counters, reportRestoreCounters(reportCounts))
    } catch (error) {
      console.error("Error restoring report files:", error)
      return {
        success: false,
        error: `Error restoring report files: ${error instanceof Error ? error.message : String(error)}`,
      }
    }

    // runs after the attachment bytes are on disk, so file hashes can be computed; old archives get their item rows here
    let rebuildFailed = false
    try {
      Object.assign(counters, rebuildCounters(await rebuildItemData(user)))
    } catch (error) {
      console.error("Error rebuilding item data after restore:", error)
      counters["Item data rebuild failed, run it again from this page"] = 0
      rebuildFailed = true
    }

    const partial = isPartialRestore({
      tables: tableResults,
      omittedFiles: omittedFileCount(metadata),
      rejectedFiles: rejectedFilesCount,
      reports: reportCounts,
      rebuildFailed,
    })
    return { success: true, data: { counters, partial } }
  } catch (error) {
    console.error("Error restoring from backup:", error)
    return {
      success: false,
      error: `Error restoring from backup: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

export async function previewItemRebuildAction(): Promise<ActionState<ItemRebuildPreview> | null> {
  const user = await getCurrentUser()
  try {
    return { success: true, data: await previewItemRebuild(user.id) }
  } catch (error) {
    console.error("Error previewing item data rebuild:", error)
    return {
      success: false,
      error: `Error previewing item data rebuild: ${error instanceof Error ? error.message : String(error)}`,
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

  const counts: ReportRestoreCounts = { restored: 0, notRestored: 0, unconfirmed: 0, missing: 0, tooLarge: 0 }
  const budget = reportRestoreBudget()
  for (const report of reports) {
    const fullPath = resolveReportPath(reportsDirectory, report.path)
    const zipFile = fullPath ? findUploadEntry(zip, report.path) : null
    if (!fullPath || !zipFile) {
      console.log(`Report file ${report.path} not found in backup`)
      counts.missing++
      continue
    }
    if (budget.exhausted()) {
      console.warn(`Report file ${report.path} not restored, the restore's report size budget is used up`)
      counts.tooLarge++
      continue
    }

    let bytes: Buffer | null
    try {
      bytes = await readZipEntryBounded(zipFile, budget.entryLimit(), budget.charge)
    } catch (error) {
      console.error(`Error reading report file ${report.path} from backup:`, error)
      counts.notRestored++
      continue
    }
    if (!bytes) {
      console.warn(`Report file ${report.path} is over the size limit, not restored`)
      counts.tooLarge++
      continue
    }

    const outcome = await restoreReportFile(user.id, report, fullPath, bytes)
    if (outcome === "restored") counts.restored++
    else if (outcome === "unconfirmed") counts.unconfirmed++
    else counts.notRestored++
  }
  return counts
}

type RestoringReport = { id: string; path: string; updatedAt: Date }

async function restoreReportFile(
  userId: string,
  report: RestoringReport,
  fullPath: string,
  bytes: Buffer
): Promise<RestoreOutcome> {
  // the folder was wiped before the restore, so a file already there was not written by it and stays
  if ((await writeFileExclusive(fullPath, bytes)).status !== "written") return "not-restored"

  const contentHash = sha256Hex(bytes)
  const claim = await claimRestoredReport(userId, report, {
    size: bytes.length,
    contentHash,
    searchText: extractSearchText(decodeReportBytes(bytes)),
  })
  const outcome = restoreClaimOutcome(claim, { path: report.path, contentHash })
  if (outcome === "not-restored") {
    console.warn(`Report ${report.id} not restored, its content is already restored for another report or it changed`)
    await removeOwnFile(fullPath)
  } else if (outcome === "unconfirmed") {
    console.warn(`Report ${report.id} not confirmed, its file is kept in case the update committed`)
  }
  return outcome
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
