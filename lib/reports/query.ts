import type { Prisma } from "@prisma/client"
import { normalizeTags } from "./tags"

export type ReportFilters = { q?: string | null; tag?: string | null }

export type ReportListQuery = { where: Prisma.ReportWhereInput; withSearchText: boolean }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// a malformed id would make Postgres reject the uuid cast, so callers answer "not found" before querying
export function isReportId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value)
}

// postgres rejects a text parameter holding NUL, so it is dropped before any filter is built
function withoutNul(value: string | null | undefined): string {
  return String(value ?? "").replace(/\0/g, "")
}

export function reportSearchQuery(q: string | null | undefined): string {
  return withoutNul(q).trim().replace(/\s+/g, " ")
}

// prisma passes contains operands into ILIKE unescaped, so "%" would match every report
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&")
}

export function reportTagFilter(tag: string | null | undefined): string {
  return normalizeTags(withoutNul(tag))[0] ?? ""
}

export function reportListQuery(userId: string, { q, tag }: ReportFilters = {}): ReportListQuery {
  const query = reportSearchQuery(q)
  const tagFilter = reportTagFilter(tag)
  const where: Prisma.ReportWhereInput = { userId }
  if (tagFilter) where.tags = { has: tagFilter }
  if (query) {
    const pattern = escapeLikePattern(query)
    where.OR = [
      { title: { contains: pattern, mode: "insensitive" } },
      { searchText: { contains: pattern, mode: "insensitive" } },
      { tags: { has: query.toLowerCase() } },
    ]
  }
  return { where, withSearchText: query.length > 0 }
}
