"use server"

import { ActionState } from "@/lib/actions"
import { getCurrentUser } from "@/lib/auth"
import {
  fileExists,
  getDirectorySize,
  getUserReportsDirectory,
  getUserUploadsDirectory,
  isEnoughStorageToUploadFile,
} from "@/lib/files"
import { sha256Hex } from "@/lib/files/hash"
import { extractSearchText, extractTitle } from "@/lib/reports/html"
import { resolveReportPath } from "@/lib/reports/paths"
import {
  deleteOutcomeAfterError,
  failedWriteOutcome,
  FailedWrite,
  isDefiniteRejection,
  leftoverError,
  replacementPath,
  ReplaceOutcome,
  settleReplace,
} from "@/lib/reports/replace"
import { applyTagChanges } from "@/lib/reports/tags"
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
  getReportUncached,
  replaceReportFile,
  ReportRow,
  ReportUpdateData,
  updateReport,
  updateReportTags,
} from "@/models/reports"
import { updateUser } from "@/models/users"
import { Prisma, User } from "@prisma/client"
import { randomInt, randomUUID } from "crypto"
import { FileHandle, mkdir, open, unlink, writeFile } from "fs/promises"
import { revalidatePath } from "next/cache"
import path from "path"

type IncomingReport = { name: string; check: ReportUploadCheck; bytes: Buffer; hash: string }

type ReplacementFile = { path: string; error?: never } | { path?: never; error: string }

const STORE_FAILED = "Could not store the file"
const UPLOAD_UNCONFIRMED = "Could not confirm the file was stored, reload the list and try again"
const REPLACE_ATTEMPTS = 3
const REPLACE_RANDOM_RANGE = 1_000_000

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
}

function knownErrorCode(error: unknown): string | null {
  return error instanceof Prisma.PrismaClientKnownRequestError ? error.code : null
}

// a rejection needs no re-read; otherwise only a row that points at the candidate file settles it
async function settleFailedWrite(
  error: unknown,
  reread: () => Promise<ReportRow | null>,
  candidatePath: string
): Promise<{ outcome: FailedWrite; row: ReportRow | null }> {
  const code = knownErrorCode(error)
  let row: ReportRow | null | undefined
  if (!isDefiniteRejection(code)) {
    try {
      row = await reread()
    } catch (readError) {
      console.error("Failed to check a report after a write error:", readError)
    }
  }
  const outcome = failedWriteOutcome(code, row, candidatePath)
  return { outcome, row: outcome === "committed" ? (row ?? null) : null }
}

function stringsFrom(formData: FormData, name: string): string[] {
  return formData.getAll(name).filter((value): value is string => typeof value === "string")
}

function reportIdFrom(formData: FormData): string | null {
  const reportId = formData.get("reportId")
  return typeof reportId === "string" && reportId ? reportId : null
}

async function writeReportFile(fullPath: string, bytes: Buffer): Promise<void> {
  await mkdir(path.dirname(fullPath), { recursive: true })
  await writeFile(fullPath, bytes)
}

async function readUploadedFile(file: File): Promise<Buffer | null> {
  try {
    return Buffer.from(await file.arrayBuffer())
  } catch (error) {
    console.error("Failed to read an uploaded report:", error)
    return null
  }
}

// "wx" never opens a file another replace created, so a file this returns is owned by this attempt alone
async function createReplacementFile(reportsDirectory: string, id: string, bytes: Buffer): Promise<ReplacementFile> {
  for (let attempt = 0; attempt < REPLACE_ATTEMPTS; attempt++) {
    const reportPath = replacementPath(id, Date.now(), randomInt(REPLACE_RANDOM_RANGE))
    const fullPath = resolveReportPath(reportsDirectory, reportPath)
    if (!fullPath) return { error: STORE_FAILED }
    await mkdir(path.dirname(fullPath), { recursive: true })
    let handle: FileHandle
    try {
      handle = await open(fullPath, "wx")
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") continue
      console.error("Failed to create a report file:", error)
      return { error: STORE_FAILED }
    }
    try {
      await handle.writeFile(bytes)
      await handle.close()
      return { path: reportPath }
    } catch (error) {
      console.error("Failed to write a report file:", error)
      await handle.close().catch(() => undefined)
      return { error: leftoverError(STORE_FAILED, await removeReportFile(fullPath)) }
    }
  }
  return { error: STORE_FAILED }
}

// a file that is already gone is what the caller wanted; false only when the file may still be there
async function removeReportFile(fullPath: string | null): Promise<boolean> {
  if (!fullPath) return true
  try {
    await unlink(fullPath)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return true
    console.error("Failed to remove a report file:", error)
    return false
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
  { name, check, bytes, hash }: IncomingReport
): Promise<ReportUploadResult> {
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
  } catch (error) {
    console.error("Failed to write a report file:", error)
    return { name, status: "rejected", reason: leftoverError(STORE_FAILED, await removeReportFile(fullPath)) }
  }

  const html = bytes.toString("utf8")
  try {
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
    if (isUniqueViolation(error)) {
      const removed = await removeReportFile(fullPath)
      // a concurrent upload of the same bytes won the unique (user, hash) index
      const winner = await getReportByHash(user.id, hash)
      if (winner && removed) return { name, status: "duplicate", existingId: winner.id }
      return { name, status: "rejected", reason: leftoverError(winner ? "Already in Reports" : STORE_FAILED, removed) }
    }
    console.error("Report upload error:", error)
    const { outcome } = await settleFailedWrite(error, () => getReportUncached(id, user.id), reportPath)
    if (outcome === "committed") return { name, status: "added", id }
    // the file stays: the row may still commit and point at it
    if (outcome === "uncertain") return { name, status: "rejected", reason: UPLOAD_UNCONFIRMED }
    return { name, status: "rejected", reason: leftoverError(STORE_FAILED, await removeReportFile(fullPath)) }
  }
}

async function settleFailedDelete(error: unknown, id: string, userId: string): Promise<FailedWrite> {
  const code = knownErrorCode(error)
  let row: ReportRow | null | undefined
  if (!isDefiniteRejection(code)) {
    try {
      row = await getReportUncached(id, userId)
    } catch (readError) {
      console.error("Failed to check a report after a delete error:", readError)
    }
  }
  return deleteOutcomeAfterError(code, row)
}

export async function uploadReportsAction(formData: FormData): Promise<ActionState<ReportUploadResult[]>> {
  try {
    const user = await getCurrentUser()
    const reportsDirectory = await getUserReportsDirectory(user)
    const results: ReportUploadResult[] = []
    // later copies of the same bytes share the first copy's result, so no file's bytes outlive its own turn
    const resultByHash = new Map<string, ReportUploadResult>()
    let storageUsed = user.storageUsed
    let added = 0

    // one at a time, so the storage check sees what the earlier files of the batch took
    for (const entry of formData.getAll("files")) {
      if (!(entry instanceof File)) {
        results.push({ name: "unknown", status: "rejected", reason: "Invalid file" })
        continue
      }
      const name = entry.name
      const check = checkReportUpload({ name, size: entry.size })
      if (!check.ok) {
        results.push({ name, status: "rejected", reason: check.reason })
        continue
      }
      const bytes = await readUploadedFile(entry)
      if (!bytes) {
        results.push({ name, status: "rejected", reason: "Could not read the file" })
        continue
      }
      const hash = sha256Hex(bytes)
      const first = resultByHash.get(hash)
      if (first) {
        results.push(batchDuplicateResult(name, first))
        continue
      }

      const result: ReportUploadResult = isEnoughStorageToUploadFile({ ...user, storageUsed }, bytes.length)
        ? await storeNewReport(user, reportsDirectory, { name, check, bytes, hash })
        : { name, status: "rejected", reason: "Insufficient storage for this file" }
      if (result.status === "added") {
        storageUsed += bytes.length
        added++
      }
      resultByHash.set(hash, result)
      results.push(result)
    }

    if (added) {
      await recomputeStorage(user)
      revalidatePath("/reports", "layout")
    }

    return { ...reportUploadOutcome(results), data: results }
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
    const reportsDirectory = await getUserReportsDirectory(user)
    const currentFile = resolveReportPath(reportsDirectory, report.path)
    const fileOnDisk = !!currentFile && (await fileExists(currentFile))
    const owner = await getReportByHash(user.id, hash)
    const decision = classifyUpload(check, owner, { id: report.id, fileOnDisk })
    if (decision.kind === "rejected") return { success: false, error: decision.reason }
    if (decision.kind === "duplicate") {
      return { success: false, error: `This file is already the report "${owner?.title ?? ""}"` }
    }
    if (decision.kind === "unchanged") return { success: true, data: report }

    const replacement = await createReplacementFile(reportsDirectory, report.id, bytes)
    if (replacement.error !== undefined) return { success: false, error: replacement.error }
    const newPath = replacement.path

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
      if (isUniqueViolation(error)) {
        outcome = "duplicate"
      } else {
        console.error("Failed to replace report file:", error)
        const settled = await settleFailedWrite(error, () => getReportUncached(report.id, user.id), newPath)
        updated = settled.row
        outcome = settled.outcome === "committed" ? "replaced" : settled.outcome === "rejected" ? "failed" : "unknown"
      }
    }

    const settlement = settleReplace(outcome, { oldPath: report.path, newPath })
    const removed = await removeReportFile(resolveReportPath(reportsDirectory, settlement.remove))
    if (!updated || settlement.error) {
      const error = settlement.error ?? "Failed to replace the report file"
      return { success: false, error: settlement.remove === newPath ? leftoverError(error, removed) : error }
    }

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
    const add = stringsFrom(formData, "addTags")
    const remove = stringsFrom(formData, "removeTags")
    const changesTags = add.length > 0 || remove.length > 0
    if (!data.title && !changesTags) return { success: false, error: "Nothing to update" }

    let updated: ReportRow | null = null
    if (data.title) {
      updated = await updateReport(reportId, user.id, data)
      if (!updated) return { success: false, error: "Report not found" }
    }
    if (changesTags) {
      const result = await updateReportTags(reportId, user.id, (tags) => applyTagChanges(tags, { add, remove }))
      if (result.status === "missing") return { success: false, error: "Report not found" }
      if (result.status === "conflict") {
        return { success: false, error: "The tags changed meanwhile, reload the report and try again" }
      }
      updated = result.row
    }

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

    const report = await getReportById(reportId, user.id)
    if (!report) return { success: false, error: "Report not found" }

    let deletedPath: string
    try {
      const deleted = await deleteReport(report.id, user.id)
      if (!deleted) return { success: false, error: "Report not found" }
      deletedPath = deleted.path
    } catch (error) {
      console.error("Failed to delete report:", error)
      const outcome = await settleFailedDelete(error, report.id, user.id)
      if (outcome === "uncertain") {
        return { success: false, error: "Could not confirm the report was deleted, reload and try again" }
      }
      if (outcome === "rejected") return { success: false, error: "Failed to delete the report" }
      deletedPath = report.path
    }

    await removeReportFile(resolveReportPath(await getUserReportsDirectory(user), deletedPath))
    await recomputeStorage(user)
    revalidatePath("/reports", "layout")
    return { success: true, data: { id: report.id } }
  } catch (error) {
    console.error("Failed to delete report:", error)
    return { success: false, error: "Failed to delete the report" }
  }
}
