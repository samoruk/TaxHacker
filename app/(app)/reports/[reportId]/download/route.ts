import { reportDownloadHeaders } from "@/lib/reports/headers"
import { NextResponse } from "next/server"
import { loadReportFile } from "../report-file"

export async function GET(request: Request, { params }: { params: Promise<{ reportId: string }> }) {
  const { reportId } = await params
  const result = await loadReportFile(reportId)
  if (result instanceof NextResponse) return result

  return new NextResponse(result.bytes, { headers: reportDownloadHeaders(result.report.filename, result.charset) })
}
