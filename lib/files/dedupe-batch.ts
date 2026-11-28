export type BatchDuplicate<T> = { file: T; duplicateOf: T }

export function dedupeBatch<T extends { hash: string }>(files: T[]): { unique: T[]; duplicates: BatchDuplicate<T>[] } {
  const firstByHash = new Map<string, T>()
  const unique: T[] = []
  const duplicates: BatchDuplicate<T>[] = []
  for (const file of files) {
    const first = firstByHash.get(file.hash)
    if (first) {
      duplicates.push({ file, duplicateOf: first })
    } else {
      firstByHash.set(file.hash, file)
      unique.push(file)
    }
  }
  return { unique, duplicates }
}
