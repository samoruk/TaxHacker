import JSZip from "jszip"
import { describe, expect, it } from "vitest"
import { readZipEntryBounded } from "@/lib/backups/zip-entry"

async function entryOf(content: string): Promise<JSZip.JSZipObject> {
  const zip = new JSZip()
  zip.file("data/uploads/reports/a.html", content)
  const archive = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" })
  const loaded = await JSZip.loadAsync(archive)
  const entry = loaded.file("data/uploads/reports/a.html")
  if (!entry) throw new Error("entry missing")
  return entry
}

describe("readZipEntryBounded", () => {
  it("returns the bytes of an entry within the limit", async () => {
    const entry = await entryOf("<p>hello</p>")
    expect((await readZipEntryBounded(entry, 1024))?.toString("utf8")).toBe("<p>hello</p>")
  })

  it("accepts an entry of exactly the limit", async () => {
    const entry = await entryOf("x".repeat(100))
    expect((await readZipEntryBounded(entry, 100))?.length).toBe(100)
  })

  it("stops at the limit for a highly compressible entry", async () => {
    const entry = await entryOf("a".repeat(3 * 1024 * 1024))
    expect(await readZipEntryBounded(entry, 1024 * 1024)).toBeNull()
  })

  it("refuses any byte when nothing is left of the budget", async () => {
    expect(await readZipEntryBounded(await entryOf("a"), 0)).toBeNull()
    expect((await readZipEntryBounded(await entryOf(""), 0))?.length).toBe(0)
  })
})

describe("readZipEntryBounded byte reporting", () => {
  it("reports every inflated byte of an entry within the limit", async () => {
    let seen = 0
    await readZipEntryBounded(await entryOf("x".repeat(5000)), 10_000, (bytes) => (seen += bytes))
    expect(seen).toBe(5000)
  })

  it("reports the bytes inflated before an oversized entry is dropped", async () => {
    let seen = 0
    const entry = await entryOf("a".repeat(3 * 1024 * 1024))
    const result = await readZipEntryBounded(entry, 1024, (bytes) => (seen += bytes))
    expect(result).toBeNull()
    expect(seen).toBeGreaterThan(1024)
    expect(seen).toBeLessThan(3 * 1024 * 1024)
  })
})
