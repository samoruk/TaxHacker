import { describe, expect, it } from "vitest"
import { skippedLabel, skippedLink, uploadOutcome } from "@/lib/files/upload-result"

describe("uploadOutcome", () => {
  it("succeeds when at least one file was stored, even with skipped or failed ones", () => {
    expect(uploadOutcome({ uploaded: 1, skipped: [], failed: [] })).toEqual({ success: true, error: null })
    expect(
      uploadOutcome({
        uploaded: 1,
        skipped: [{ name: "a.jpg", existingFileId: "f1", transactionId: null, inUnsorted: true }],
        failed: [{ name: "b.jpg", error: "Could not store the file" }],
      }).success
    ).toBe(true)
  })

  it("refuses a duplicate-only upload", () => {
    const outcome = uploadOutcome({
      uploaded: 0,
      skipped: [
        { name: "a.jpg", existingFileId: "f1", transactionId: "t1", inUnsorted: false },
        { name: "b.jpg", existingFileId: "f2", transactionId: null, inUnsorted: true },
      ],
      failed: [],
    })
    expect(outcome.success).toBe(false)
    expect(outcome.error).toBe("Already uploaded, nothing new stored: a.jpg, b.jpg")
  })

  it("reports failures when nothing was stored", () => {
    const outcome = uploadOutcome({ uploaded: 0, skipped: [], failed: [{ name: "a.jpg", error: "Invalid file" }] })
    expect(outcome).toEqual({ success: false, error: "a.jpg: Invalid file" })
  })

  it("refuses an empty batch", () => {
    expect(uploadOutcome({ uploaded: 0, skipped: [], failed: [] }).success).toBe(false)
  })
})

describe("skippedLabel", () => {
  it("says where the existing copy lives", () => {
    expect(skippedLabel({ name: "a.jpg", existingFileId: "f1", transactionId: "t1", inUnsorted: false })).toBe(
      "a.jpg: already attached to a transaction"
    )
    expect(skippedLabel({ name: "a.jpg", existingFileId: "f1", transactionId: null, inUnsorted: true })).toBe(
      "a.jpg: already in Unsorted"
    )
    expect(skippedLabel({ name: "a.jpg", existingFileId: null, transactionId: null, inUnsorted: false })).toBe(
      "a.jpg: same file twice in this upload"
    )
  })

  it("never claims Unsorted for a reviewed file no transaction lists", () => {
    expect(skippedLabel({ name: "a.jpg", existingFileId: "f1", transactionId: null, inUnsorted: false })).toBe(
      "a.jpg: already uploaded"
    )
  })
})

describe("skippedLink", () => {
  it("links to the transaction or to Unsorted, and to nothing else", () => {
    expect(skippedLink({ name: "a.jpg", existingFileId: "f1", transactionId: "t1", inUnsorted: false })).toBe(
      "/transactions/t1"
    )
    expect(skippedLink({ name: "a.jpg", existingFileId: "f1", transactionId: null, inUnsorted: true })).toBe(
      "/unsorted"
    )
    expect(skippedLink({ name: "a.jpg", existingFileId: "f1", transactionId: null, inUnsorted: false })).toBeNull()
    expect(skippedLink({ name: "a.jpg", existingFileId: null, transactionId: null, inUnsorted: false })).toBeNull()
  })
})
