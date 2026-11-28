export type ClaimableFile = { id: string; path: string; isReviewed: boolean }

export const FILE_NOT_FOUND = "File not found"
export const FILE_ALREADY_SAVED = "This file has already been saved as a transaction"

export function claimRefusal(file: ClaimableFile | null | undefined): string | null {
  if (!file) return FILE_NOT_FOUND
  if (file.isReviewed) return FILE_ALREADY_SAVED
  return null
}

export type ClaimedSaveSteps<Tx, F extends ClaimableFile, T> = {
  transaction: <R>(work: (tx: Tx) => Promise<R>) => Promise<R>
  lockFile: (tx: Tx) => Promise<F | null>
  createTransaction: (tx: Tx) => Promise<T>
  finish: (tx: Tx, file: F, transaction: T) => Promise<void>
}

export type ClaimedSaveResult<T> = { saved: true; transaction: T } | { saved: false; error: string }

class ClaimRefused extends Error {}

// the file row stays locked from the claim to the commit, so a second save waits and then sees it reviewed;
// the bytes stay at their upload path, so a rollback or crash never leaves them where the row does not point
export async function saveClaimedFile<Tx, F extends ClaimableFile, T>(
  steps: ClaimedSaveSteps<Tx, F, T>
): Promise<ClaimedSaveResult<T>> {
  try {
    const transaction = await steps.transaction(async (tx) => {
      const file = await steps.lockFile(tx)
      const refusal = claimRefusal(file)
      if (refusal || !file) throw new ClaimRefused(refusal ?? FILE_NOT_FOUND)
      const created = await steps.createTransaction(tx)
      await steps.finish(tx, file, created)
      return created
    })
    return { saved: true, transaction }
  } catch (error) {
    if (error instanceof ClaimRefused) return { saved: false, error: error.message }
    throw error
  }
}

function fileIdList(current: unknown): string[] {
  return Array.isArray(current) ? current.filter((id): id is string => typeof id === "string") : []
}

export function appendFileIds(current: unknown, added: string[]): string[] {
  const existing = fileIdList(current)
  const seen = new Set(existing)
  const merged = [...existing]
  for (const id of added) {
    if (seen.has(id)) continue
    seen.add(id)
    merged.push(id)
  }
  return merged
}

export function removeFileId(current: unknown, fileId: string): { files: string[]; removed: boolean } {
  const existing = fileIdList(current)
  const files = existing.filter((id) => id !== fileId)
  return { files, removed: files.length !== existing.length }
}
