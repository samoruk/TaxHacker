import { describe, expect, it } from "vitest"
import { dedupeBatch } from "@/lib/files/dedupe-batch"

const file = (name: string, hash: string) => ({ name, hash })

describe("dedupeBatch", () => {
  it("keeps the first of two identical files and reports the second", () => {
    const a = file("receipt.jpg", "h1")
    const b = file("receipt (1).jpg", "h1")
    const c = file("other.jpg", "h2")
    const { unique, duplicates } = dedupeBatch([a, b, c])
    expect(unique).toEqual([a, c])
    expect(duplicates).toEqual([{ file: b, duplicateOf: a }])
  })

  it("keeps every file when all are unique", () => {
    const files = [file("a", "h1"), file("b", "h2"), file("c", "h3")]
    expect(dedupeBatch(files)).toEqual({ unique: files, duplicates: [] })
  })

  it("keeps one file when all are identical", () => {
    const files = [file("a", "h1"), file("b", "h1"), file("c", "h1")]
    const { unique, duplicates } = dedupeBatch(files)
    expect(unique).toEqual([files[0]])
    expect(duplicates.map((duplicate) => [duplicate.file.name, duplicate.duplicateOf.name])).toEqual([
      ["b", "a"],
      ["c", "a"],
    ])
  })

  it("handles an empty batch", () => {
    expect(dedupeBatch([])).toEqual({ unique: [], duplicates: [] })
  })
})
