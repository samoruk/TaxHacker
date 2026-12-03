import { ReportHeader } from "@/components/reports/report-header"
import { getCurrentUser } from "@/lib/auth"
import { fileExists, getUserReportsDirectory } from "@/lib/files"
import { REPORT_SANDBOX } from "@/lib/reports/headers"
import { reportRawHref } from "@/lib/reports/links"
import { resolveReportPath } from "@/lib/reports/paths"
import { getReportById, getReportTags } from "@/models/reports"
import { FileX } from "lucide-react"
import { Metadata } from "next"
import { notFound } from "next/navigation"

export const metadata: Metadata = {
  title: "Report",
  description: "A saved HTML report",
}

export default async function ReportPage({
  params,
}: {
  params: Promise<{ reportId: string }>
}): Promise<React.ReactElement> {
  const { reportId } = await params
  const user = await getCurrentUser()
  const [report, allTags] = await Promise.all([getReportById(reportId, user.id), getReportTags(user.id)])
  if (!report) notFound()

  const fullPath = resolveReportPath(await getUserReportsDirectory(user), report.path)
  const fileMissing = !fullPath || !(await fileExists(fullPath))

  return (
    // a min height instead of a fixed one: a tall header pushes the frame down and the page scrolls
    <div className="flex flex-col gap-4 min-h-[calc(100dvh-60px-2rem)] md:min-h-[calc(100dvh-2rem)]">
      <ReportHeader
        report={{ id: report.id, title: report.title, tags: report.tags, path: report.path }}
        allTags={allTags}
        fileMissing={fileMissing}
      />
      {fileMissing ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-md border border-dashed p-6 text-center">
          <FileX className="h-8 w-8 text-muted-foreground" />
          <p className="font-medium">The file of this report is missing on disk.</p>
          <p className="text-sm text-muted-foreground">Replace it with a new copy, or delete the report.</p>
        </div>
      ) : (
        // keyed by the path, so a replaced file loads into a fresh frame
        <iframe
          key={report.path}
          src={reportRawHref(report.id)}
          sandbox={REPORT_SANDBOX}
          referrerPolicy="no-referrer"
          title={report.title}
          className="w-full flex-1 min-h-[420px] rounded-md border bg-white"
        />
      )}
    </div>
  )
}
