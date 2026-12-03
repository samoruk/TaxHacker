import { isDefiniteRejection } from "./replace"

export const REPORTS_RESTORED_COUNTER = "Restored reports"
export const REPORTS_NOT_RESTORED_COUNTER =
  "Reports not restored (same content as another report, or changed meanwhile)"
export const REPORT_FILES_MISSING_COUNTER = "Report files not in the backup"

export type RestoreClaim =
  | { kind: "updated"; count: number }
  | { kind: "failed"; code: string | null; row: { path: string; contentHash: string } | null | undefined }

export type RestoreOutcome = "restored" | "not-restored"

export type ReportRestoreCounts = { restored: number; notRestored: number; missing: number }

// an archived hash is never trusted before the bytes are checked, and it must stay unique per user meanwhile
export function placeholderReportHash(id: string): string {
  return `missing-${id}`
}

// the file counts as published only when the conditional update claimed the row; after an error only a row that
// already carries the new hash at that path proves it, anything else removes the written file, so no bytes outlive
// a row that still describes the archive instead of them
export function restoreClaimOutcome(
  claim: RestoreClaim,
  expected: { path: string; contentHash: string }
): RestoreOutcome {
  if (claim.kind === "updated") return claim.count === 1 ? "restored" : "not-restored"
  if (isDefiniteRejection(claim.code)) return "not-restored"
  const row = claim.row
  return row && row.path === expected.path && row.contentHash === expected.contentHash ? "restored" : "not-restored"
}

export function reportRestoreCounters(counts: ReportRestoreCounts): Record<string, number> {
  return {
    [REPORTS_RESTORED_COUNTER]: counts.restored,
    [REPORTS_NOT_RESTORED_COUNTER]: counts.notRestored,
    ...(counts.missing > 0 ? { [REPORT_FILES_MISSING_COUNTER]: counts.missing } : {}),
  }
}
