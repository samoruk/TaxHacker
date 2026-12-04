import "server-only"

import { dedupeBatch } from "@/lib/files/dedupe-batch"
import { sha256Hex } from "@/lib/files/hash"
import { uploadDecision } from "@/lib/files/hash-holder"
import { shrinkImage } from "@/lib/files/shrink-image"
import { FailedUpload, SkippedUpload, UploadResult } from "@/lib/files/upload-result"
import { createFile, createFileReplacingStaleHash, deleteFileRows, getFilesByHashes } from "@/models/files"
import { File as FileRecord, Prisma } from "@prisma/client"
import { randomUUID } from "crypto"
import { mkdir, unlink, writeFile } from "fs/promises"
import path from "path"

type Owner = Omit<SkippedUpload, "name">

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
}

async function removeQuietly(fullPath: string): Promise<void> {
  try {
    await unlink(fullPath)
  } catch (error) {
    console.error("Failed to remove a refused upload:", error)
  }
}

export async function discardStoredFiles(
  userId: string,
  uploadsDirectory: string,
  stored: Pick<FileRecord, "id" | "path">[]
): Promise<void> {
  await deleteFileRows(
    userId,
    stored.map((file) => file.id)
  )
  for (const file of stored) {
    await removeQuietly(path.join(uploadsDirectory, path.normalize(file.path)))
  }
}

export async function storeUploadedFiles({
  userId,
  uploadsDirectory,
  entries,
  relativePathFor,
  isReviewed,
  transactionId = null,
}: {
  userId: string
  uploadsDirectory: string
  entries: FormDataEntryValue[]
  relativePathFor: (fileId: string, filename: string) => Promise<string>
  isReviewed: boolean
  transactionId?: string | null
}): Promise<UploadResult & { stored: FileRecord[] }> {
  const failed: FailedUpload[] = []
  const skipped: SkippedUpload[] = []
  const stored: FileRecord[] = []

  // only the hash is kept here: each buffer is read again in its own store turn, so a batch never holds every original
  const incoming: { file: File; hash: string }[] = []
  for (const entry of entries) {
    if (!(entry instanceof File)) {
      failed.push({ name: typeof entry === "string" ? entry : "unknown", error: "Invalid file" })
      continue
    }
    incoming.push({ file: entry, hash: sha256Hex(new Uint8Array(await entry.arrayBuffer())) })
  }

  const { unique, duplicates } = dedupeBatch(incoming)
  const knownFiles = await getFilesByHashes(
    userId,
    unique.map((item) => item.hash)
  )
  const known = new Map(knownFiles.map((owner) => [owner.contentHash, owner]))
  const owners = new Map<string, Owner>()

  for (const { file, hash } of unique) {
    const decision = uploadDecision(known.get(hash))
    if (!decision.store) {
      owners.set(hash, decision.owner)
      skipped.push({ name: file.name, ...decision.owner })
      continue
    }

    const fileId = randomUUID()
    let fullPath: string | null = null
    try {
      const buffer = Buffer.from(await file.arrayBuffer())
      const shrunk = await shrinkImage({ buffer, filename: file.name, mimetype: file.type })
      const relativePath = await relativePathFor(fileId, shrunk.filename)
      fullPath = path.join(uploadsDirectory, relativePath)
      await mkdir(path.dirname(fullPath), { recursive: true })
      await writeFile(fullPath, shrunk.buffer)

      const data = {
        id: fileId,
        filename: shrunk.filename,
        path: relativePath,
        mimetype: shrunk.mimetype,
        isReviewed,
        // the original's digest, so a re-upload of the same photo still dedupes whatever sharp outputs
        contentHash: hash,
        metadata: {
          size: shrunk.buffer.length,
          lastModified: file.lastModified,
          ...(shrunk.shrunk && { sourceHash: hash }),
        },
      }
      const record = decision.staleFileId
        ? await createFileReplacingStaleHash(userId, data, decision.staleFileId)
        : await createFile(userId, data)
      stored.push(record)
      owners.set(hash, { existingFileId: record.id, transactionId, inUnsorted: !isReviewed })
    } catch (error) {
      if (fullPath) await removeQuietly(fullPath)
      if (isUniqueViolation(error)) {
        // a concurrent upload of the same bytes won the unique (user, hash) index
        const [winner] = await getFilesByHashes(userId, [hash])
        const winnerDecision = uploadDecision(winner)
        const owner: Owner = winnerDecision.store
          ? { existingFileId: winner?.id ?? null, transactionId: null, inUnsorted: false }
          : winnerDecision.owner
        owners.set(hash, owner)
        skipped.push({ name: file.name, ...owner })
      } else {
        console.error("Upload error:", error)
        failed.push({ name: file.name, error: "Could not store the file" })
      }
    }
  }

  for (const { file: duplicate, duplicateOf } of duplicates) {
    const owner = owners.get(duplicateOf.hash)
    skipped.push({
      name: duplicate.file.name,
      existingFileId: owner?.existingFileId ?? null,
      transactionId: owner?.transactionId ?? null,
      inUnsorted: owner?.inUnsorted ?? false,
    })
  }

  return { uploaded: stored.length, skipped, failed, stored }
}
