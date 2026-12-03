import type { ModelRestoreResult } from "@/lib/backups/rows"
import type { ReportRestoreCounts } from "@/lib/reports/restore"

export type RestoreProblems = {
  tables: ModelRestoreResult[]
  omittedFiles: number
  rejectedFiles: number
  reports: ReportRestoreCounts
  rebuildFailed: boolean
}

export function isPartialRestore(problems: RestoreProblems): boolean {
  const { tables, omittedFiles, rejectedFiles, reports, rebuildFailed } = problems
  return (
    tables.some((table) => table.failed > 0 || table.unreadable) ||
    omittedFiles > 0 ||
    rejectedFiles > 0 ||
    reports.notRestored > 0 ||
    reports.unconfirmed > 0 ||
    reports.missing > 0 ||
    reports.tooLarge > 0 ||
    rebuildFailed
  )
}

export function restoreHeading(partial: boolean): string {
  return partial ? "Backup restored with problems — see the counts below" : "Backup restored successfully"
}
