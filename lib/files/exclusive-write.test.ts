import { mkdtemp, readFile, rm, writeFile } from "fs/promises"
import os from "os"
import path from "path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { removeOwnFile, writeFileExclusive } from "@/lib/files/exclusive-write"

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "exclusive-write-"))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe("writeFileExclusive", () => {
  it("creates the file and any missing folder", async () => {
    const target = path.join(dir, "reports", "a.html")
    expect(await writeFileExclusive(target, Buffer.from("<p>a</p>"))).toEqual({ status: "written" })
    expect(await readFile(target, "utf8")).toBe("<p>a</p>")
  })

  it("never overwrites a file that is already there", async () => {
    const target = path.join(dir, "a.html")
    await writeFile(target, "first")
    expect(await writeFileExclusive(target, Buffer.from("second"))).toEqual({ status: "exists" })
    expect(await readFile(target, "utf8")).toBe("first")
  })

  it("lets only one of two concurrent writers create the file", async () => {
    const target = path.join(dir, "a.html")
    const results = await Promise.all([
      writeFileExclusive(target, Buffer.from("one")),
      writeFileExclusive(target, Buffer.from("two")),
    ])
    expect(results.map((result) => result.status).sort()).toEqual(["exists", "written"])
  })

  it("reports a failure when the folder cannot be created", async () => {
    const blocker = path.join(dir, "file")
    await writeFile(blocker, "x")
    expect(await writeFileExclusive(path.join(blocker, "a.html"), Buffer.from("a"))).toMatchObject({
      status: "failed",
    })
  })
})

describe("removeOwnFile", () => {
  it("removes a file and treats a missing one as removed", async () => {
    const target = path.join(dir, "a.html")
    await writeFile(target, "x")
    expect(await removeOwnFile(target)).toBe(true)
    expect(await removeOwnFile(target)).toBe(true)
  })
})
