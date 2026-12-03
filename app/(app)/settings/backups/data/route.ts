import { getCurrentUser } from "@/lib/auth"
import { BACKUP_MAX_FILE_BYTES, backupMetadata, OmittedFile, tableExportFailedMessage } from "@/lib/backups/metadata"
import { uploadEntryName } from "@/lib/backups/upload-entries"
import { fileExists, getUserUploadsDirectory } from "@/lib/files"
import { MODEL_BACKUP, modelToJSON } from "@/models/backups"
import fs from "fs/promises"
import JSZip from "jszip"
import { NextResponse } from "next/server"
import path from "path"

const BACKUP_VERSION = "1.0"

export async function GET() {
  const user = await getCurrentUser()
  const userUploadsDirectory = await getUserUploadsDirectory(user)

  try {
    const zip = new JSZip()
    const rootFolder = zip.folder("data")
    if (!rootFolder) {
      console.error("Failed to create zip folder")
      return new NextResponse("Internal Server Error", { status: 500 })
    }

    // a restore deletes every table first, so an archive without one of them must never be handed out
    for (const backup of MODEL_BACKUP) {
      try {
        const jsonContent = await modelToJSON(user.id, backup)
        rootFolder.file(backup.filename, jsonContent)
      } catch (error) {
        console.error(`Error exporting table ${backup.filename}:`, error)
        return new NextResponse(tableExportFailedMessage(backup.filename), {
          status: 500,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        })
      }
    }

    const uploadsFolder = rootFolder.folder("uploads")
    if (!uploadsFolder) {
      console.error("Failed to create uploads folder")
      return new NextResponse("Internal Server Error", { status: 500 })
    }

    const omittedFiles: OmittedFile[] = []
    const uploadedFiles = await getAllFilePaths(userUploadsDirectory)
    for (const file of uploadedFiles) {
      const entryName = uploadEntryName(userUploadsDirectory, file)
      let size: number | null = null
      try {
        // Check file size before reading
        const stats = await fs.stat(file)
        size = stats.size
        if (stats.size > BACKUP_MAX_FILE_BYTES) {
          console.warn(
            `Skipping large file ${file} (${Math.round(stats.size / 1024 / 1024)}MB > ${
              BACKUP_MAX_FILE_BYTES / 1024 / 1024
            }MB limit)`
          )
          omittedFiles.push({ path: entryName, size: stats.size, reason: "too-large" })
          continue
        }

        const fileContent = await fs.readFile(file)
        uploadsFolder.file(entryName, fileContent)
      } catch (error) {
        console.error(`Error reading file ${file}:`, error)
        omittedFiles.push({ path: entryName, size, reason: "unreadable" })
      }
    }

    // written after the files, so it can list the ones too large to include
    rootFolder.file(
      "metadata.json",
      JSON.stringify(
        backupMetadata(
          BACKUP_VERSION,
          MODEL_BACKUP.map((m) => m.filename),
          omittedFiles
        ),
        null,
        2
      )
    )

    const archive = await zip.generateAsync({ type: "blob" })

    return new NextResponse(archive, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename="data.zip"`,
      },
    })
  } catch (error) {
    console.error("Error exporting database:", error)
    return new NextResponse("Internal Server Error", { status: 500 })
  }
}

async function getAllFilePaths(dirPath: string): Promise<string[]> {
  const filePaths: string[] = []

  async function readDirectoryRecursively(currentPath: string) {
    const isDirExists = await fileExists(currentPath)
    if (!isDirExists) {
      return
    }

    const entries = await fs.readdir(currentPath, { withFileTypes: true })
    for (const entry of entries) {
      const fullPath = path.join(currentPath, entry.name)
      if (entry.isDirectory()) {
        await readDirectoryRecursively(fullPath)
      } else {
        filePaths.push(fullPath)
      }
    }
  }

  await readDirectoryRecursively(dirPath)

  return filePaths
}
