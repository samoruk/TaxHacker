import { describe, expect, it } from "vitest"
import {
  filesFreedByDelete,
  holderPlace,
  isOrphan,
  listedFileIds,
  ORPHAN_GRACE_MS,
  orphanFileIds,
  uploadDecision,
} from "./hash-holder"

const NOW = new Date("2026-11-29T12:00:00Z")
const OLD = new Date(NOW.getTime() - ORPHAN_GRACE_MS)
const FRESH = new Date(NOW.getTime() - ORPHAN_GRACE_MS + 1000)
const F1 = "11111111-1111-4111-8111-111111111111"
const F2 = "22222222-2222-4222-8222-222222222222"
const F3 = "33333333-3333-4333-8333-333333333333"

describe("holderPlace", () => {
  it("places a listed file in its transaction", () => {
    expect(holderPlace({ isReviewed: true, transactionId: "t1", createdAt: OLD }, NOW)).toBe("transaction")
  })

  it("places an unreviewed file in Unsorted", () => {
    expect(holderPlace({ isReviewed: false, transactionId: null, createdAt: OLD }, NOW)).toBe("unsorted")
  })

  it("treats a reviewed file no transaction lists as an orphan once the grace period is over", () => {
    expect(holderPlace({ isReviewed: true, transactionId: null, createdAt: OLD }, NOW)).toBe("orphan")
    expect(holderPlace({ isReviewed: true, transactionId: null, createdAt: FRESH }, NOW)).toBe("attaching")
  })
})

describe("isOrphan", () => {
  it("needs reviewed, unlisted and old", () => {
    expect(isOrphan({ isReviewed: true, createdAt: OLD }, false, NOW)).toBe(true)
    expect(isOrphan({ isReviewed: true, createdAt: OLD }, true, NOW)).toBe(false)
    expect(isOrphan({ isReviewed: false, createdAt: OLD }, false, NOW)).toBe(false)
    expect(isOrphan({ isReviewed: true, createdAt: FRESH }, false, NOW)).toBe(false)
  })
})

describe("uploadDecision", () => {
  it("stores a file nobody holds", () => {
    expect(uploadDecision(undefined)).toEqual({ store: true, staleFileId: null })
  })

  it("stores over a reviewed-but-unowned orphan and names it so its hash is cleared", () => {
    expect(uploadDecision({ id: "f1", transactionId: null, place: "orphan" })).toEqual({
      store: true,
      staleFileId: "f1",
    })
  })

  it("refuses when a transaction holds the bytes", () => {
    expect(uploadDecision({ id: "f1", transactionId: "t1", place: "transaction" })).toEqual({
      store: false,
      owner: { existingFileId: "f1", transactionId: "t1", inUnsorted: false },
    })
  })

  it("refuses when Unsorted holds the bytes and says so", () => {
    expect(uploadDecision({ id: "f1", transactionId: null, place: "unsorted" })).toEqual({
      store: false,
      owner: { existingFileId: "f1", transactionId: null, inUnsorted: true },
    })
  })

  it("refuses while a fresh upload is still being attached, without claiming it is in Unsorted", () => {
    expect(uploadDecision({ id: "f1", transactionId: null, place: "attaching" })).toEqual({
      store: false,
      owner: { existingFileId: "f1", transactionId: null, inUnsorted: false },
    })
  })
})

describe("listedFileIds", () => {
  it("collects string ids from array lists and ignores everything else", () => {
    expect([...listedFileIds([[F1, 7, F2], null, { a: F3 }, [F1]])]).toEqual([F1, F2])
  })
})

describe("orphanFileIds", () => {
  it("returns only old reviewed files that no transaction lists", () => {
    const files = [
      { id: F1, isReviewed: true, createdAt: OLD },
      { id: F2, isReviewed: true, createdAt: OLD },
      { id: F3, isReviewed: false, createdAt: OLD },
      { id: "fresh", isReviewed: true, createdAt: FRESH },
    ]
    expect([...orphanFileIds(files, [[F2]], NOW)]).toEqual([F1])
  })
})

describe("filesFreedByDelete", () => {
  it("frees the deleted transactions' files unless a surviving transaction still lists them", () => {
    expect(filesFreedByDelete([[F1, F2], [F3]], [[F2]])).toEqual([F1, F3])
  })

  it("skips malformed ids and duplicates", () => {
    expect(filesFreedByDelete([[F1, "not-a-uuid", F1], "junk"], [])).toEqual([F1])
  })

  it("frees nothing for transactions without files", () => {
    expect(filesFreedByDelete([[], null], [])).toEqual([])
  })
})
