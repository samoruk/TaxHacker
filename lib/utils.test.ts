import { describe, expect, it } from "vitest"
import { chunk, codeFromName, formatBytes } from "@/lib/utils"

describe("formatBytes", () => {
  it("formats kilobytes and megabytes", () => {
    expect(formatBytes(1024)).toBe("1 KB")
    expect(formatBytes(1536)).toBe("1.5 KB")
    expect(formatBytes(5 * 1024 * 1024)).toBe("5 MB")
  })

  it("handles zero and caps at gigabytes", () => {
    expect(formatBytes(0)).toBe("0 Bytes")
    expect(formatBytes(2 * 1024 ** 4)).toBe("2048 GB")
  })
})

describe("codeFromName", () => {
  it("slugifies to a lowercase underscore code", () => {
    expect(codeFromName("Home & Garden")).toBe("home_and_garden")
    expect(codeFromName("Groceries & Food")).toBe("groceries_and_fo")
  })

  it("truncates to the max length and handles empty input", () => {
    expect(codeFromName("A very long category name here", 6)).toBe("a_very")
    expect(codeFromName("")).toBe("")
  })
})

describe("chunk", () => {
  it("splits into batches of the given size, the last one shorter", () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
    expect(chunk([1, 2, 3, 4], 2)).toEqual([
      [1, 2],
      [3, 4],
    ])
  })

  it("keeps a list no longer than the size in one batch and gives none for an empty list", () => {
    expect(chunk(["a", "b"], 1000)).toEqual([["a", "b"]])
    expect(chunk([], 1000)).toEqual([])
  })

  it("covers 2500 ids in three batches of at most 1000, in order", () => {
    const ids = Array.from({ length: 2500 }, (_, index) => `id-${index}`)
    const batches = chunk(ids, 1000)
    expect(batches.map((batch) => batch.length)).toEqual([1000, 1000, 500])
    expect(batches.flat()).toEqual(ids)
  })

  it("rejects a size that is not a positive integer", () => {
    expect(() => chunk([1], 0)).toThrow(RangeError)
    expect(() => chunk([1], 1.5)).toThrow(RangeError)
  })
})
