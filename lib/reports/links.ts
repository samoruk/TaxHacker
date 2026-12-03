import { reportSearchQuery, reportTagFilter } from "./query"

export type ReportSearchParams = { q?: string | string[]; tag?: string | string[] }

export type ReportListFilters = { q: string; tag: string }

function firstParam(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? ""
}

export function reportListFilters(params: ReportSearchParams): ReportListFilters {
  return { q: reportSearchQuery(firstParam(params.q)), tag: reportTagFilter(firstParam(params.tag)) }
}

export function reportsListHref({ q, tag }: Partial<ReportListFilters>): string {
  const params = new URLSearchParams()
  if (q) params.set("q", q)
  if (tag) params.set("tag", tag)
  const query = params.toString()
  return query ? `/reports?${query}` : "/reports"
}

export function reportHref(id: string): string {
  return `/reports/${encodeURIComponent(id)}`
}

export function reportRawHref(id: string): string {
  return `${reportHref(id)}/raw`
}

export function reportDownloadHref(id: string): string {
  return `${reportHref(id)}/download`
}
