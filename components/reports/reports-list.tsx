import { aucklandDay } from "@/lib/duplicates/match"
import { reportHref, reportsListHref } from "@/lib/reports/links"
import { formatBytes } from "@/lib/utils"
import Link from "next/link"

export type ReportListItem = {
  id: string
  title: string
  tags: string[]
  size: number
  createdAt: Date
  excerpt: string | null
}

export function ReportsList({
  reports,
  filtered,
}: {
  reports: ReportListItem[]
  filtered: boolean
}): React.ReactElement {
  if (!reports.length) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 min-h-[200px]">
        <p className="text-muted-foreground">
          {filtered ? "No reports match this search." : "No reports yet — drop .html files here."}
        </p>
      </div>
    )
  }

  return (
    <ul className="flex flex-col divide-y rounded-md border">
      {reports.map((report) => (
        <li key={report.id} className="flex flex-col gap-1 p-4">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <Link href={reportHref(report.id)} className="font-medium hover:underline break-words min-w-0">
              {report.title}
            </Link>
            <span className="text-sm text-muted-foreground whitespace-nowrap">
              {aucklandDay(report.createdAt)} · {formatBytes(report.size)}
            </span>
          </div>
          {report.tags.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {report.tags.map((tag) => (
                <Link
                  key={tag}
                  href={reportsListHref({ tag })}
                  className="max-w-full break-all rounded-md bg-secondary px-2 py-0.5 text-xs text-secondary-foreground hover:bg-secondary/80"
                >
                  {tag}
                </Link>
              ))}
            </div>
          )}
          {report.excerpt && <p className="text-sm text-muted-foreground break-words">{report.excerpt}</p>}
        </li>
      ))}
    </ul>
  )
}
