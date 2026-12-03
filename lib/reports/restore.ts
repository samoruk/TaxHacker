import { isDefiniteRejection } from "./replace"
import { REPORT_MAX_BYTES } from "./upload"

export const REPORTS_RESTORED_COUNTER = "Restored reports"
export const REPORTS_NOT_RESTORED_COUNTER =
  "Reports not restored (same content as another report, or changed meanwhile)"
export const REPORTS_NOT_CONFIRMED_COUNTER = "Reports not confirmed (file kept, reload the reports to check)"
export const REPORT_FILES_MISSING_COUNTER = "Report files not in the backup"
export const REPORT_FILES_TOO_LARGE_COUNTER = "Report files over the size limit, not restored"

// bounds what a crafted archive can make one restore write into the reports folder
export const REPORT_RESTORE_TOTAL_MAX_BYTES = 512 * 1024 * 1024

export type RestoreClaim =
  | { kind: "updated"; count: number }
  | { kind: "failed"; code: string | null; row: { path: string; contentHash: string } | null | undefined }

// "unconfirmed": the update threw without a definite outcome, so it may still commit and the file must stay
export type RestoreOutcome = "restored" | "not-restored" | "unconfirmed"

export type ReportRestoreCounts = {
  restored: number
  notRestored: number
  unconfirmed: number
  missing: number
  tooLarge: number
}

// an archived hash is never trusted before the bytes are checked, and it must stay unique per user meanwhile
export function placeholderReportHash(id: string): string {
  return `missing-${id}`
}

// the written file goes only after a definite no: a 0-row conditional update or a rejection code; under read
// committed a re-read can miss an in-flight commit, so a row that does not carry the new hash proves nothing
export function restoreClaimOutcome(
  claim: RestoreClaim,
  expected: { path: string; contentHash: string }
): RestoreOutcome {
  if (claim.kind === "updated") return claim.count === 1 ? "restored" : "not-restored"
  if (isDefiniteRejection(claim.code)) return "not-restored"
  const row = claim.row
  return row && row.path === expected.path && row.contentHash === expected.contentHash ? "restored" : "unconfirmed"
}

// one entry may inflate to no more than an upload may hold, and never past what is left of the whole restore's budget
export function reportEntryLimit(remainingBytes: number): number {
  return Math.max(0, Math.min(REPORT_MAX_BYTES, Math.floor(remainingBytes)))
}

export type ReportRestoreBudget = {
  charge: (bytes: number) => void
  exhausted: () => boolean
  entryLimit: () => number
}

// every inflated byte is charged, also those of an entry later dropped as oversized or broken
export function reportRestoreBudget(totalBytes: number = REPORT_RESTORE_TOTAL_MAX_BYTES): ReportRestoreBudget {
  let used = 0
  return {
    charge: (bytes) => {
      if (Number.isFinite(bytes) && bytes > 0) used += bytes
    },
    exhausted: () => used >= totalBytes,
    entryLimit: () => reportEntryLimit(totalBytes - used),
  }
}

export function reportRestoreCounters(counts: ReportRestoreCounts): Record<string, number> {
  return {
    [REPORTS_RESTORED_COUNTER]: counts.restored,
    [REPORTS_NOT_RESTORED_COUNTER]: counts.notRestored,
    ...(counts.unconfirmed > 0 ? { [REPORTS_NOT_CONFIRMED_COUNTER]: counts.unconfirmed } : {}),
    ...(counts.missing > 0 ? { [REPORT_FILES_MISSING_COUNTER]: counts.missing } : {}),
    ...(counts.tooLarge > 0 ? { [REPORT_FILES_TOO_LARGE_COUNTER]: counts.tooLarge } : {}),
  }
}
