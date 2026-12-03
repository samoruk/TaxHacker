import { reportFilePath } from "./upload"

const TAIL_DIGITS = 6

export type ReplaceOutcome = "replaced" | "stale" | "duplicate" | "failed"

export type ReplaceSettlement = { remove: string | null; error: string | null }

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
  return { remove: newPath, error: "Failed to replace the report file" }
}
