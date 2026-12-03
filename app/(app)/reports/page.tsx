import { ReportListItem, ReportsList } from "@/components/reports/reports-list"
import { ReportsSearch } from "@/components/reports/reports-search"
import { UploadZone } from "@/components/reports/upload-zone"
import { getCurrentUser } from "@/lib/auth"
import { searchExcerpt } from "@/lib/reports/excerpt"
import { reportListFilters, ReportSearchParams } from "@/lib/reports/links"
import { getReports, getReportTags } from "@/models/reports"
import { Metadata } from "next"

export const metadata: Metadata = {
  title: "Reports",
  description: "Saved HTML reports, searchable by text and tags",
}

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<ReportSearchParams>
}): Promise<React.ReactElement> {
  const user = await getCurrentUser()
  const filters = reportListFilters(await searchParams)
  const [rows, tags] = await Promise.all([getReports(user.id, filters), getReportTags(user.id)])
  // only the excerpt goes to the page, never the search text itself
  const reports: ReportListItem[] = rows.map((row) => ({
    id: row.id,
    title: row.title,
    tags: row.tags,
    size: row.size,
    createdAt: row.createdAt,
    excerpt: filters.q ? searchExcerpt(row.searchText ?? "", filters.q) : null,
  }))

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-2 mb-8">
        <h2 className="flex flex-row gap-3 md:gap-5">
          <span className="text-3xl font-bold tracking-tight">Reports</span>
          <span className="text-3xl tracking-tight opacity-20">{reports.length}</span>
        </h2>
      </header>

      <main className="flex flex-col gap-6">
        <UploadZone />
        <ReportsSearch q={filters.q} tag={filters.tag} tags={tags} />
        <ReportsList reports={reports} filtered={Boolean(filters.q || filters.tag)} />
      </main>
    </>
  )
}
