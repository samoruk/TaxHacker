import "server-only"

import { getCurrentUser } from "@/lib/auth"
import { getUserReportsDirectory } from "@/lib/files"
import { reportEncoding } from "@/lib/reports/decode"
import { resolveReportPath } from "@/lib/reports/paths"
import { getReportById, ReportRow } from "@/models/reports"
import fs from "fs/promises"
import { NextResponse } from "next/server"

export type ReportFile = { report: ReportRow; bytes: Buffer; charset: string }

// shared by the raw and download routes: auth, ownership, path guard, 404 for a missing row or file
export async function loadReportFile(reportId: string): Promise<ReportFile | NextResponse> {
  const user = await getCurrentUser()
  const report = await getReportById(reportId, user.id)
  if (!report) {
    return new NextResponse("Report not found", { status: 404 })
  }

  const fullPath = resolveReportPath(await getUserReportsDirectory(user), report.path)
  if (!fullPath) {
    console.error(`Report ${report.id} has an invalid path: ${report.path}`)
    return new NextResponse("Report file not found", { status: 404 })
  }

  try {
    const bytes = await fs.readFile(fullPath)
    return { report, bytes, charset: reportEncoding(bytes) }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return new NextResponse("Report file not found", { status: 404 })
    }
    console.error("Error reading report file:", error)
    return new NextResponse("Internal Server Error", { status: 500 })
  }
}
