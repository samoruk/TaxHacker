"use server"

import { ActionState } from "@/lib/actions"
import { getCurrentUser } from "@/lib/auth"
import { prisma } from "@/lib/db"
import { uploadEntryCandidates } from "@/lib/backups/upload-entries"
import { getUserReportsDirectory, getUserUploadsDirectory } from "@/lib/files"
import { sha256Hex } from "@/lib/files/hash"
import { ItemRebuildResult, rebuildCounters } from "@/lib/items/rebuild"
import { extractSearchText } from "@/lib/reports/html"
import { resolveReportPath } from "@/lib/reports/paths"
import { MODEL_BACKUP, modelFromJSON } from "@/models/backups"
import { rebuildItemData } from "@/models/transaction-items"
import { User } from "@prisma/client"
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
    const metadataFile = zip.file("data/metadata.json")
    if (metadataFile) {
      const metadataContent = await metadataFile.async("string")
      try {
        const metadata = JSON.parse(metadataContent)
        if (!metadata.version || !SUPPORTED_BACKUP_VERSIONS.includes(metadata.version)) {
          return {
            success: false,
            error: `Incompatible backup version: ${
              metadata.version || "unknown"
            }. Supported versions: ${SUPPORTED_BACKUP_VERSIONS.join(", ")}`,
          }
        }
        console.log(`Restoring backup version ${metadata.version} created at ${metadata.timestamp}`)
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

    const counters: Record<string, number> = {}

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
      const files = await prisma.file.findMany({
        where: {
          userId: user.id,
        },
      })

      const userUploadsDirectory = await getUserUploadsDirectory(user)

      for (const file of files) {
        // backups made on windows store paths with backslashes, which never match zip entries on linux
        const filePathWithoutPrefix = path.normalize(file.path.replace(/\\/g, "/").replace(/^.*\/uploads\//, ""))
        const zipFile = findUploadEntry(zip, filePathWithoutPrefix)
        if (!zipFile) {
          console.log(`File ${file.path} not found in backup`)
          continue
        }

        const fileContents = await zipFile.async("nodebuffer")
        const fullFilePath = path.join(userUploadsDirectory, filePathWithoutPrefix)
        if (!fullFilePath.startsWith(path.normalize(userUploadsDirectory))) {
          console.error(`Attempted path traversal detected for file ${file.path}`)
          continue
        }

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
    } catch (error) {
      console.error("Error restoring uploaded files:", error)
      return {
        success: false,
        error: `Error restoring uploaded files: ${error instanceof Error ? error.message : String(error)}`,
      }
    }

    try {
      counters["Restored reports"] = await restoreReportFiles(user, zip)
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
async function restoreReportFiles(user: User, zip: JSZip): Promise<number> {
  const reports = await prisma.report.findMany({
    where: { userId: user.id },
    select: { id: true, path: true, updatedAt: true },
  })
  const reportsDirectory = await getUserReportsDirectory(user)

  let restored = 0
  for (const report of reports) {
    const fullPath = resolveReportPath(reportsDirectory, report.path)
    const zipFile = fullPath ? findUploadEntry(zip, report.path) : null
    if (!fullPath || !zipFile) {
      console.log(`Report file ${report.path} not found in backup`)
      continue
    }

    try {
      const bytes = await zipFile.async("nodebuffer")
      await fs.mkdir(path.dirname(fullPath), { recursive: true })
      await fs.writeFile(fullPath, bytes)
      await prisma.report.update({
        where: { id: report.id },
        data: {
          size: bytes.length,
          contentHash: sha256Hex(bytes),
          searchText: extractSearchText(bytes.toString("utf8")),
          // the rebuild of derived fields is not an edit, so the archived change time survives
          updatedAt: report.updatedAt,
        },
      })
      restored++
    } catch (error) {
      console.error(`Error restoring report file ${report.path}:`, error)
    }
  }
  return restored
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
