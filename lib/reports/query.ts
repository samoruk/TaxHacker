import type { Prisma } from "@prisma/client"
import { normalizeTags } from "./tags"

export type ReportFilters = { q?: string | null; tag?: string | null }

export type ReportListQuery = { where: Prisma.ReportWhereInput; withSearchText: boolean }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// a malformed id would make Postgres reject the uuid cast, so callers answer "not found" before querying
export function isReportId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value)
}

export function reportSearchQuery(q: string | null | undefined): string {
  return String(q ?? "")
    .trim()
    .replace(/\s+/g, " ")
}

export function reportListQuery(userId: string, { q, tag }: ReportFilters = {}): ReportListQuery {
  const query = reportSearchQuery(q)
  const tagFilter = normalizeTags(String(tag ?? ""))[0]
  const where: Prisma.ReportWhereInput = { userId }
  if (tagFilter) where.tags = { has: tagFilter }
  if (query) {
    where.OR = [
      { title: { contains: query, mode: "insensitive" } },
      { searchText: { contains: query, mode: "insensitive" } },
      { tags: { has: query.toLowerCase() } },
    ]
  }
  return { where, withSearchText: query.length > 0 }
}
