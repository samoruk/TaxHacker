// an upload for a transaction stores its reviewed row before listing it, so a young unlisted row is still attaching
export const ORPHAN_GRACE_MS = 10 * 60 * 1000

export type HashHolder = { isReviewed: boolean; transactionId: string | null; createdAt: Date }
export type HolderPlace = "transaction" | "unsorted" | "attaching" | "orphan"

export function isOrphan(file: { isReviewed: boolean; createdAt: Date }, listed: boolean, now: Date): boolean {
  return file.isReviewed && !listed && now.getTime() - file.createdAt.getTime() >= ORPHAN_GRACE_MS
}

export function holderPlace(holder: HashHolder, now: Date): HolderPlace {
  if (holder.transactionId) return "transaction"
  if (!holder.isReviewed) return "unsorted"
  return isOrphan(holder, false, now) ? "orphan" : "attaching"
}

export type KnownHolder = { id: string; transactionId: string | null; place: HolderPlace }
export type HolderOwner = { existingFileId: string; transactionId: string | null; inUnsorted: boolean }

// an orphan (reviewed, listed by no transaction) never blocks an upload: it gives up its hash and keeps row and bytes
export function uploadDecision(
  holder: KnownHolder | undefined
): { store: true; staleFileId: string | null } | { store: false; owner: HolderOwner } {
  if (!holder) return { store: true, staleFileId: null }
  if (holder.place === "orphan") return { store: true, staleFileId: holder.id }
  return {
    store: false,
    owner: { existingFileId: holder.id, transactionId: holder.transactionId, inUnsorted: holder.place === "unsorted" },
  }
}

export function listedFileIds(transactionFileLists: unknown[]): Set<string> {
  const listed = new Set<string>()
  for (const files of transactionFileLists) {
    if (!Array.isArray(files)) continue
    for (const id of files) if (typeof id === "string") listed.add(id)
  }
  return listed
}

export function orphanFileIds(
  files: { id: string; isReviewed: boolean; createdAt: Date }[],
  transactionFileLists: unknown[],
  now: Date
): Set<string> {
  const listed = listedFileIds(transactionFileLists)
  return new Set(files.filter((file) => isOrphan(file, listed.has(file.id), now)).map((file) => file.id))
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// a file another surviving transaction still lists stays; malformed ids are skipped so they cannot fail the delete
export function filesFreedByDelete(deletedLists: unknown[], remainingLists: unknown[]): string[] {
  const remaining = listedFileIds(remainingLists)
  return [...listedFileIds(deletedLists)].filter((id) => UUID.test(id) && !remaining.has(id))
}
