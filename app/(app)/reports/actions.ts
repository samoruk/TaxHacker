"use server"

import { ActionState } from "@/lib/actions"
import { getCurrentUser } from "@/lib/auth"
import {
  getDirectorySize,
  getUserReportsDirectory,
  getUserUploadsDirectory,
  isEnoughStorageToUploadFile,
} from "@/lib/files"
import { dedupeBatch } from "@/lib/files/dedupe-batch"
import { sha256Hex } from "@/lib/files/hash"
import { extractSearchText, extractTitle } from "@/lib/reports/html"
import { resolveReportPath } from "@/lib/reports/paths"
import { replacementPath, ReplaceOutcome, settleReplace } from "@/lib/reports/replace"
import { normalizeTags } from "@/lib/reports/tags"
import {
  batchDuplicateResult,
  checkReportUpload,
  classifyUpload,
  ReportUploadCheck,
  ReportUploadResult,
  reportFilePath,
  reportTitleInput,
  reportUploadOutcome,
} from "@/lib/reports/upload"
import {
  createReport,
  deleteReport,
  getReportByHash,
  getReportById,
  replaceReportFile,
  ReportRow,
  ReportUpdateData,
  updateReport,
} from "@/models/reports"
import { updateUser } from "@/models/users"
import { Prisma, User } from "@prisma/client"
import { randomInt, randomUUID } from "crypto"
import { FileHandle, mkdir, open, unlink, writeFile } from "fs/promises"
import { revalidatePath } from "next/cache"
import path from "path"

type IncomingReport = { index: number; file: File; check: ReportUploadCheck; bytes: Buffer; hash: string }

const STORE_FAILED = "Could not store the file"
const REPLACE_ATTEMPTS = 3
const REPLACE_RANDOM_RANGE = 1_000_000

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
}

function reportIdFrom(formData: FormData): string | null {
  const reportId = formData.get("reportId")
  return typeof reportId === "string" && reportId ? reportId : null
}

async function writeReportFile(fullPath: string, bytes: Buffer): Promise<void> {
  await mkdir(path.dirname(fullPath), { recursive: true })
  await writeFile(fullPath, bytes)
}

// "wx" never opens a file another replace created, so a file this returns is owned by this attempt alone
async function createReplacementFile(reportsDirectory: string, id: string, bytes: Buffer): Promise<string | null> {
  for (let attempt = 0; attempt < REPLACE_ATTEMPTS; attempt++) {
    const reportPath = replacementPath(id, Date.now(), randomInt(REPLACE_RANDOM_RANGE))
    const fullPath = resolveReportPath(reportsDirectory, reportPath)
    if (!fullPath) return null
    await mkdir(path.dirname(fullPath), { recursive: true })
    let handle: FileHandle
    try {
      handle = await open(fullPath, "wx")
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue
      console.error("Failed to create a report file:", error)
      return null
    }
    try {
      await handle.writeFile(bytes)
      await handle.close()
      return reportPath
    } catch (error) {
      console.error("Failed to write a report file:", error)
      await handle.close().catch(() => undefined)
      await removeReportFile(fullPath)
      return null
    }
  }
  return null
}

// a file that is already gone is what the caller wanted, so only other failures are logged
async function removeReportFile(fullPath: string | null): Promise<void> {
  if (!fullPath) return
  try {
    await unlink(fullPath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") console.error("Failed to remove a report file:", error)
  }
}

// the row change already happened, so a failed recount is logged instead of failing the action
async function recomputeStorage(user: User): Promise<void> {
  try {
    const storageUsed = await getDirectorySize(await getUserUploadsDirectory(user))
    await updateUser(user.id, { storageUsed })
  } catch (error) {
    console.error("Failed to recompute storage used:", error)
  }
}

async function storeNewReport(
  user: User,
  reportsDirectory: string,
  { file, check, bytes, hash }: IncomingReport
): Promise<ReportUploadResult> {
  const name = file.name
  const owner = await getReportByHash(user.id, hash)
  const decision = classifyUpload(check, owner)
  if (decision.kind === "rejected") return { name, status: "rejected", reason: decision.reason }
  if (decision.kind === "duplicate") return { name, status: "duplicate", existingId: decision.existingId }

  const id = randomUUID()
  const reportPath = reportFilePath(id)
  const fullPath = resolveReportPath(reportsDirectory, reportPath)
  if (!fullPath) return { name, status: "rejected", reason: STORE_FAILED }
  try {
    await writeReportFile(fullPath, bytes)
    const html = bytes.toString("utf8")
    await createReport(user.id, {
      id,
      title: extractTitle(html, name),
      filename: name,
      path: reportPath,
      size: bytes.length,
      contentHash: hash,
      searchText: extractSearchText(html),
    })
    return { name, status: "added", id }
  } catch (error) {
    await removeReportFile(fullPath)
    if (isUniqueViolation(error)) {
      // a concurrent upload of the same bytes won the unique (user, hash) index
      const winner = await getReportByHash(user.id, hash)
      if (winner) return { name, status: "duplicate", existingId: winner.id }
    }
    console.error("Report upload error:", error)
    return { name, status: "rejected", reason: STORE_FAILED }
  }
}

export async function uploadReportsAction(formData: FormData): Promise<ActionState<ReportUploadResult[]>> {
  try {
    const user = await getCurrentUser()
    const reportsDirectory = await getUserReportsDirectory(user)
    const entries = formData.getAll("files")
    const results: (ReportUploadResult | null)[] = entries.map(() => null)

    const incoming: IncomingReport[] = []
    for (const [index, entry] of entries.entries()) {
      if (!(entry instanceof File)) {
        results[index] = { name: "unknown", status: "rejected", reason: "Invalid file" }
        continue
      }
      const check = checkReportUpload({ name: entry.name, size: entry.size })
      if (!check.ok) {
        results[index] = { name: entry.name, status: "rejected", reason: check.reason }
        continue
      }
      const bytes = Buffer.from(await entry.arrayBuffer())
      incoming.push({ index, file: entry, check, bytes, hash: sha256Hex(bytes) })
    }

    const { unique, duplicates } = dedupeBatch(incoming)
    let storageUsed = user.storageUsed
    let added = 0
    // one at a time, so the storage check sees what the earlier files of the batch took
    for (const item of unique) {
      if (!isEnoughStorageToUploadFile({ ...user, storageUsed }, item.bytes.length)) {
        results[item.index] = { name: item.file.name, status: "rejected", reason: "Insufficient storage for this file" }
        continue
      }
      const result = await storeNewReport(user, reportsDirectory, item)
      if (result.status === "added") {
        storageUsed += item.bytes.length
        added++
      }
      results[item.index] = result
    }

    for (const { file: duplicate, duplicateOf } of duplicates) {
      const first = results[duplicateOf.index]
      results[duplicate.index] = first
        ? batchDuplicateResult(duplicate.file.name, first)
        : { name: duplicate.file.name, status: "rejected", reason: STORE_FAILED }
    }

    if (added) {
      await recomputeStorage(user)
      revalidatePath("/reports", "layout")
    }

    const data = results.filter((result): result is ReportUploadResult => result !== null)
    return { ...reportUploadOutcome(data), data }
  } catch (error) {
    console.error("Report upload error:", error)
    return { success: false, error: "Report upload failed" }
  }
}

export async function replaceReportAction(formData: FormData): Promise<ActionState<ReportRow>> {
  try {
    const user = await getCurrentUser()
    const reportId = reportIdFrom(formData)
    const file = formData.get("file")
    if (!reportId || !(file instanceof File)) return { success: false, error: "Report and file are required" }

    const report = await getReportById(reportId, user.id)
    if (!report) return { success: false, error: "Report not found" }

    const check = checkReportUpload({ name: file.name, size: file.size })
    if (!check.ok) return { success: false, error: check.reason }
    if (!isEnoughStorageToUploadFile(user, file.size)) {
      return { success: false, error: "Insufficient storage to upload this file" }
    }

    const bytes = Buffer.from(await file.arrayBuffer())
    const hash = sha256Hex(bytes)
    const owner = await getReportByHash(user.id, hash)
    const decision = classifyUpload(check, owner, report.id)
    if (decision.kind === "rejected") return { success: false, error: decision.reason }
    if (decision.kind === "duplicate") {
      return { success: false, error: `This file is already the report "${owner?.title ?? ""}"` }
    }
    if (decision.kind === "unchanged") return { success: true, data: report }

    const reportsDirectory = await getUserReportsDirectory(user)
    const newPath = await createReplacementFile(reportsDirectory, report.id, bytes)
    if (!newPath) return { success: false, error: STORE_FAILED }

    let updated: ReportRow | null = null
    let outcome: ReplaceOutcome
    try {
      updated = await replaceReportFile(report.id, user.id, report.path, {
        path: newPath,
        size: bytes.length,
        contentHash: hash,
        searchText: extractSearchText(bytes.toString("utf8")),
        filename: file.name,
      })
      outcome = updated ? "replaced" : "stale"
    } catch (error) {
      outcome = isUniqueViolation(error) ? "duplicate" : "failed"
      if (outcome === "failed") console.error("Failed to replace report file:", error)
    }

    const settlement = settleReplace(outcome, { oldPath: report.path, newPath })
    await removeReportFile(resolveReportPath(reportsDirectory, settlement.remove))
    if (!updated || settlement.error) return { success: false, error: settlement.error }

    await recomputeStorage(user)
    revalidatePath("/reports", "layout")
    return { success: true, data: updated }
  } catch (error) {
    console.error("Failed to replace report file:", error)
    return { success: false, error: "Failed to replace the report file" }
  }
}

export async function updateReportAction(formData: FormData): Promise<ActionState<ReportRow>> {
  try {
    const user = await getCurrentUser()
    const reportId = reportIdFrom(formData)
    if (!reportId) return { success: false, error: "Report is required" }

    // each field is optional, so the title and the tags can be edited on their own
    const data: ReportUpdateData = {}
    if (formData.has("title")) {
      const title = reportTitleInput(formData.get("title"))
      if (!title) return { success: false, error: "Title cannot be empty" }
      data.title = title
    }
    if (formData.has("tags")) {
      data.tags = normalizeTags(formData.getAll("tags").filter((tag): tag is string => typeof tag === "string"))
    }
    if (!Object.keys(data).length) return { success: false, error: "Nothing to update" }

    const updated = await updateReport(reportId, user.id, data)
    if (!updated) return { success: false, error: "Report not found" }

    revalidatePath("/reports", "layout")
    return { success: true, data: updated }
  } catch (error) {
    console.error("Failed to update report:", error)
    return { success: false, error: "Failed to update the report" }
  }
}

export async function deleteReportAction(formData: FormData): Promise<ActionState<{ id: string }>> {
  try {
    const user = await getCurrentUser()
    const reportId = reportIdFrom(formData)
    if (!reportId) return { success: false, error: "Report is required" }

    const deleted = await deleteReport(reportId, user.id)
    if (!deleted) return { success: false, error: "Report not found" }

    await removeReportFile(resolveReportPath(await getUserReportsDirectory(user), deleted.path))
    await recomputeStorage(user)
    revalidatePath("/reports", "layout")
    return { success: true, data: { id: deleted.id } }
  } catch (error) {
    console.error("Failed to delete report:", error)
    return { success: false, error: "Failed to delete the report" }
  }
}
