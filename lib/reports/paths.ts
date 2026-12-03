import path from "path"
import { isValidReportPath } from "./upload"

const REPORTS_PREFIX = "reports/"

// the whitelist already rules out traversal; the prefix check is the same guard unlinkStoredFile uses
export function resolveReportPath(reportsDirectory: string, reportPath: unknown): string | null {
  if (!isValidReportPath(reportPath)) return null
  const directory = path.resolve(reportsDirectory)
  const fullPath = path.resolve(directory, reportPath.slice(REPORTS_PREFIX.length))
  return fullPath.startsWith(directory + path.sep) ? fullPath : null
}
