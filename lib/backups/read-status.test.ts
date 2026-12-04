import { mkdtemp, rm, writeFile } from "fs/promises"
import os from "os"
import path from "path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { readBackupStatus } from "@/lib/backups/read-status"
import { backupSummary } from "@/lib/backups/status"

const NOW = new Date("2026-12-05T12:00:00+13:00")

const BOX_FRESH = {
  day: "2026-12-05",
  finishedAt: "2026-12-05T03:04:10+13:00",
  ok: true,
  warnings: [],
  lastOkDay: "2026-12-05",
}

const LAPTOP_FRESH = { day: "2026-12-05", pulledAt: "2026-12-05T09:01:00+13:00", ok: true, host: "LAPTOP" }

let directory: string

const write = (name: string, value: unknown) =>
  writeFile(path.join(directory, name), typeof value === "string" ? value : JSON.stringify(value))

const levels = async () => {
  const { box, laptop } = await readBackupStatus(directory)
  return backupSummary(box, laptop, NOW).parts.map((part) => `${part.name} ${part.label} ${part.level}`)
}

beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "backup-status-"))
})

afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe("readBackupStatus", () => {
  it("reads fresh box and laptop files", async () => {
    await write("box.json", BOX_FRESH)
    await write("laptop.json", LAPTOP_FRESH)
    expect(await readBackupStatus(directory)).toEqual({
      box: { kind: "box", ...BOX_FRESH },
      laptop: { kind: "laptop", ...LAPTOP_FRESH },
    })
    expect(await levels()).toEqual(["Backup 8 h ok", "laptop 12 h ok"])
  })

  it("shows stale files as warn and bad", async () => {
    await write("box.json", {
      ...BOX_FRESH,
      day: "2026-12-03",
      finishedAt: "2026-12-03T23:00:00+13:00",
      lastOkDay: "2026-12-03",
    })
    await write("laptop.json", { ...LAPTOP_FRESH, day: "2026-11-26" })
    expect(await levels()).toEqual(["Backup 37 h warn", "laptop 9 d bad"])
  })

  it("shows failed runs as bad", async () => {
    await write("box.json", { ...BOX_FRESH, ok: false, lastOkDay: "2026-12-04" })
    await write("laptop.json", { ...LAPTOP_FRESH, ok: false })
    expect(await levels()).toEqual(["Backup 36 h bad", "laptop 12 h bad"])
  })

  it("returns null for missing files, and for a missing folder", async () => {
    expect(await readBackupStatus(directory)).toEqual({ box: null, laptop: null })
    expect(await readBackupStatus(path.join(directory, "absent"))).toEqual({ box: null, laptop: null })
    expect(await levels()).toEqual(["Backup none bad", "laptop none bad"])
  })

  it("returns null for a malformed file or one of the other kind", async () => {
    await write("box.json", LAPTOP_FRESH)
    await write("laptop.json", "{ not json")
    expect(await readBackupStatus(directory)).toEqual({ box: null, laptop: null })
  })
})
