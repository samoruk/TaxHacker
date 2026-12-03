import { reportFilePath } from "./upload"

const TAIL_DIGITS = 6

// the database refused these statements before writing anything; transport errors, timeouts (P2024), transaction
// API errors (P2028), write conflicts (P2034) and codes a result read or decode can raise (P2005, P2016, P2023) are
// left out on purpose and count as uncertain
const REJECTION_CODES = new Set([
  "P2000",
  "P2002",
  "P2003",
  "P2004",
  "P2006",
  "P2007",
  "P2008",
  "P2009",
  "P2011",
  "P2012",
  "P2013",
  "P2014",
  "P2015",
  "P2017",
  "P2018",
  "P2019",
  "P2020",
  "P2021",
  "P2022",
  "P2025",
  "P2026",
  "P2029",
  "P2033",
])

// "unknown": the update threw without a definite outcome and the row does not point at the new file (yet)
export type ReplaceOutcome = "replaced" | "stale" | "duplicate" | "failed" | "unknown"

export type ReplaceSettlement = { remove: string | null; error: string | null }

export type FailedWrite = "committed" | "rejected" | "uncertain"

// the random tail keeps two replaces of the same millisecond apart; exclusive creation catches any remaining clash
export function replacementPath(id: string, now: number, random: number): string {
  const tail = String(Math.floor(Math.abs(random)) % 10 ** TAIL_DIGITS).padStart(TAIL_DIGITS, "0")
  return reportFilePath(id, `${Math.max(0, Math.floor(now))}${tail}`)
}

// only the attempt whose conditional update won owns the old file; every other attempt removes only its own new file
export function settleReplace(
  outcome: ReplaceOutcome,
  { oldPath, newPath }: { oldPath: string; newPath: string }
): ReplaceSettlement {
  if (outcome === "replaced") return { remove: oldPath === newPath ? null : oldPath, error: null }
  if (outcome === "stale") {
    return { remove: newPath, error: "The report changed meanwhile, reload it and try again" }
  }
  if (outcome === "duplicate") return { remove: newPath, error: "Another report already has this file" }
  if (outcome === "unknown") {
    return { remove: null, error: "Could not confirm the file was replaced, reload the report and try again" }
  }
  return { remove: newPath, error: "Failed to replace the report file" }
}

export function isDefiniteRejection(code: string | null): boolean {
  return code !== null && REJECTION_CODES.has(code)
}

// a write that threw may still have committed; the new path is unique to its attempt, so a row that points at it
// proves the commit, and that file must stay
export function committedAfterError(row: { path: string } | null | undefined, newPath: string): boolean {
  return row?.path === newPath
}

// under read committed a re-read can run before an in-flight commit is visible, so a row without the new path
// proves nothing; row is undefined when the re-read was skipped or failed
export function failedWriteOutcome(
  code: string | null,
  row: { path: string } | null | undefined,
  newPath: string
): FailedWrite {
  if (isDefiniteRejection(code)) return "rejected"
  return committedAfterError(row, newPath) ? "committed" : "uncertain"
}

// the row existed before the delete, so its absence proves a committed delete; a row still there may belong to a
// delete whose commit is not visible yet
export function deleteOutcomeAfterError(code: string | null, row: { id: string } | null | undefined): FailedWrite {
  if (isDefiniteRejection(code)) return "rejected"
  return row === null ? "committed" : "uncertain"
}

export function leftoverError(error: string, removed: boolean): string {
  return removed ? error : `${error}; a leftover copy of the file could not be removed`
}
