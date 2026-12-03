import "server-only"

import { prisma } from "@/lib/db"
import { isReportId, ReportFilters, reportListQuery } from "@/lib/reports/query"
import { countTags, TagCount } from "@/lib/reports/tags"
import { Prisma, Report } from "@prisma/client"
import { cache } from "react"

export type ReportRow = Omit<Report, "searchText">
export type ReportListRow = ReportRow & { searchText?: string }
export type ReportHashOwner = Pick<Report, "id" | "title">

export type ReportCreateData = Pick<Report, "id" | "title" | "filename" | "path" | "size" | "contentHash"> & {
  tags?: string[]
  searchText?: string
}

export type ReportFileData = Pick<Report, "path" | "size" | "contentHash" | "searchText" | "filename">

export type ReportUpdateData = Partial<
  Pick<Report, "title" | "filename" | "path" | "size" | "contentHash" | "tags" | "searchText">
>

const NEWEST_FIRST: Prisma.ReportOrderByWithRelationInput[] = [{ createdAt: "desc" }, { id: "desc" }]

function isNotFound(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025"
}

// search text can reach 200 000 chars per report, so it is only loaded when a search needs an excerpt
export const getReports = cache(async (userId: string, filters: ReportFilters = {}): Promise<ReportListRow[]> => {
  const { where, withSearchText } = reportListQuery(userId, filters)
  if (withSearchText) return await prisma.report.findMany({ where, orderBy: NEWEST_FIRST })
  return await prisma.report.findMany({ where, omit: { searchText: true }, orderBy: NEWEST_FIRST })
})

export const getReportById = cache(async (id: string, userId: string): Promise<ReportRow | null> => {
  if (!isReportId(id)) return null
  return await prisma.report.findFirst({ where: { id, userId }, omit: { searchText: true } })
})

// not cached: it checks the row again after a write in the same request whose outcome is unknown
export const getReportUncached = async (id: string, userId: string): Promise<ReportRow | null> => {
  if (!isReportId(id)) return null
  return await prisma.report.findFirst({ where: { id, userId }, omit: { searchText: true } })
}

export const getReportByHash = async (userId: string, contentHash: string): Promise<ReportHashOwner | null> => {
  return await prisma.report.findUnique({
    where: { userId_contentHash: { userId, contentHash } },
    select: { id: true, title: true },
  })
}

export const getReportTags = cache(async (userId: string): Promise<TagCount[]> => {
  const reports = await prisma.report.findMany({ where: { userId }, select: { tags: true } })
  return countTags(reports)
})

export const createReport = async (userId: string, data: ReportCreateData): Promise<ReportRow> => {
  return await prisma.report.create({ data: { ...data, userId }, omit: { searchText: true } })
}

export const updateReport = async (id: string, userId: string, data: ReportUpdateData): Promise<ReportRow | null> => {
  if (!isReportId(id)) return null
  try {
    return await prisma.report.update({ where: { id, userId }, data, omit: { searchText: true } })
  } catch (error) {
    if (isNotFound(error)) return null
    throw error
  }
}

export type ReportTagsUpdate =
  | { status: "updated"; row: ReportRow }
  | { status: "missing" }
  | { status: "conflict" }
  | { status: "refused" }

const TAG_UPDATE_ATTEMPTS = 3

// compare-and-set on the tag list: a change computed from tags another request just replaced is recomputed, not written;
// a change that returns null for the tags it was computed from is not written at all
export const updateReportTags = async (
  id: string,
  userId: string,
  change: (tags: string[]) => string[] | null
): Promise<ReportTagsUpdate> => {
  if (!isReportId(id)) return { status: "missing" }
  for (let attempt = 0; attempt < TAG_UPDATE_ATTEMPTS; attempt++) {
    const current = await prisma.report.findFirst({ where: { id, userId }, select: { tags: true } })
    if (!current) return { status: "missing" }
    const next = change(current.tags)
    if (!next) return { status: "refused" }
    const { count } = await prisma.report.updateMany({
      where: { id, userId, tags: { equals: current.tags } },
      data: { tags: next },
    })
    if (count !== 1) continue
    const row = await prisma.report.findFirst({ where: { id, userId }, omit: { searchText: true } })
    return row ? { status: "updated", row } : { status: "missing" }
  }
  return { status: "conflict" }
}

// matches only while the row still points at the file the caller read, so of two racing replaces one wins
export const replaceReportFile = async (
  id: string,
  userId: string,
  currentPath: string,
  data: ReportFileData
): Promise<ReportRow | null> => {
  if (!isReportId(id)) return null
  return await prisma.$transaction(async (tx) => {
    const { count } = await tx.report.updateMany({ where: { id, userId, path: currentPath }, data })
    if (count !== 1) return null
    return await tx.report.findFirst({ where: { id, userId }, omit: { searchText: true } })
  })
}

// returns the deleted row's path so the caller removes the file only after the row is gone
export const deleteReport = async (id: string, userId: string): Promise<Pick<Report, "id" | "path"> | null> => {
  if (!isReportId(id)) return null
  try {
    return await prisma.report.delete({ where: { id, userId }, select: { id: true, path: true } })
  } catch (error) {
    if (isNotFound(error)) return null
    throw error
  }
}
