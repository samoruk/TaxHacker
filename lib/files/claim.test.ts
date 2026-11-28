import { describe, expect, it } from "vitest"
import {
  appendFileIds,
  claimRefusal,
  ClaimableFile,
  ClaimedSaveSteps,
  FILE_ALREADY_SAVED,
  FILE_NOT_FOUND,
  removeFileId,
  saveClaimedFile,
} from "./claim"

type Fake = { committed: string[]; log: string[] }

function fakeSteps(
  file: ClaimableFile | null,
  overrides: Partial<ClaimedSaveSteps<Fake, ClaimableFile, { id: string }>> = {}
): { steps: ClaimedSaveSteps<Fake, ClaimableFile, { id: string }>; db: Fake } {
  const db: Fake = { committed: [], log: [] }
  const steps: ClaimedSaveSteps<Fake, ClaimableFile, { id: string }> = {
    transaction: async (work) => {
      const tx: Fake = { committed: [], log: db.log }
      const result = await work(tx)
      db.committed.push(...tx.committed)
      return result
    },
    lockFile: async (tx) => {
      tx.log.push("lock")
      return file
    },
    createTransaction: async (tx) => {
      tx.log.push("create")
      tx.committed.push("transaction")
      return { id: "t1" }
    },
    finish: async (tx, claimed, transaction) => {
      tx.log.push(`finish ${transaction.id} ${claimed.path}`)
      tx.committed.push("file reviewed")
    },
    ...overrides,
  }
  return { steps, db }
}

const unreviewed: ClaimableFile = { id: "f1", path: "unsorted/a.jpg", isReviewed: false }

describe("claimRefusal", () => {
  it("accepts an unreviewed file", () => {
    expect(claimRefusal(unreviewed)).toBeNull()
  })

  it("refuses a missing or already reviewed file", () => {
    expect(claimRefusal(null)).toBe(FILE_NOT_FOUND)
    expect(claimRefusal(undefined)).toBe(FILE_NOT_FOUND)
    expect(claimRefusal({ ...unreviewed, isReviewed: true })).toBe(FILE_ALREADY_SAVED)
  })
})

describe("saveClaimedFile", () => {
  it("locks, creates and finishes in that order inside one transaction, keeping the upload path", async () => {
    const { steps, db } = fakeSteps(unreviewed)
    const result = await saveClaimedFile(steps)
    expect(result).toEqual({ saved: true, transaction: { id: "t1" } })
    expect(db.log).toEqual(["lock", "create", "finish t1 unsorted/a.jpg"])
    expect(db.committed).toEqual(["transaction", "file reviewed"])
  })

  it("refuses a file a concurrent save already claimed and creates nothing", async () => {
    const { steps, db } = fakeSteps({ ...unreviewed, isReviewed: true })
    const result = await saveClaimedFile(steps)
    expect(result).toEqual({ saved: false, error: FILE_ALREADY_SAVED })
    expect(db.log).toEqual(["lock"])
    expect(db.committed).toEqual([])
  })

  it("refuses a file that is gone", async () => {
    const { steps, db } = fakeSteps(null)
    expect(await saveClaimedFile(steps)).toEqual({ saved: false, error: FILE_NOT_FOUND })
    expect(db.committed).toEqual([])
  })

  it("rolls everything back when a write after the create fails", async () => {
    const { steps, db } = fakeSteps(unreviewed, {
      finish: async () => {
        throw new Error("update failed")
      },
    })
    await expect(saveClaimedFile(steps)).rejects.toThrow("update failed")
    expect(db.committed).toEqual([])
    expect(db.log).toEqual(["lock", "create"])
  })

  it("passes a failed commit through with no file step left to undo", async () => {
    const { steps: base, db } = fakeSteps(unreviewed)
    const steps = {
      ...base,
      transaction: async <R>(work: (tx: Fake) => Promise<R>): Promise<R> => {
        await work({ committed: [], log: db.log })
        throw new Error("commit failed")
      },
    }
    await expect(saveClaimedFile(steps)).rejects.toThrow("commit failed")
    expect(db.log).toEqual(["lock", "create", "finish t1 unsorted/a.jpg"])
    expect(db.committed).toEqual([])
  })
})

describe("appendFileIds", () => {
  it("appends to the list read under the lock, keeping its order", () => {
    expect(appendFileIds(["a", "b"], ["c", "d"])).toEqual(["a", "b", "c", "d"])
  })

  it("never drops a file a concurrent attachment added and never repeats one", () => {
    expect(appendFileIds(["a", "x"], ["x", "c", "c"])).toEqual(["a", "x", "c"])
  })

  it("treats a missing or malformed list as empty", () => {
    expect(appendFileIds(null, ["c"])).toEqual(["c"])
    expect(appendFileIds({ files: ["a"] }, ["c"])).toEqual(["c"])
    expect(appendFileIds(["a", 3, null], ["c"])).toEqual(["a", "c"])
  })
})

describe("removeFileId", () => {
  it("removes the file from the list read under the lock and keeps a concurrent addition", () => {
    expect(removeFileId(["a", "b", "c"], "b")).toEqual({ files: ["a", "c"], removed: true })
  })

  it("removes every copy of a repeated id", () => {
    expect(removeFileId(["a", "b", "a"], "a")).toEqual({ files: ["b"], removed: true })
  })

  it("reports a file that is not attached", () => {
    expect(removeFileId(["a"], "z")).toEqual({ files: ["a"], removed: false })
    expect(removeFileId(null, "z")).toEqual({ files: [], removed: false })
    expect(removeFileId(["a", 3], "z")).toEqual({ files: ["a"], removed: false })
  })
})
