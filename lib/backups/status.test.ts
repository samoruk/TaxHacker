import { describe, expect, it } from "vitest"
import { aucklandDayStart, backupAge, BackupStatus, formatAge, parseBackupStatus } from "@/lib/backups/status"

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

const BOX_OK = {
  day: "2026-12-05",
  finishedAt: "2026-12-05T03:04:10+13:00",
  ok: true,
  warnings: [],
  lastOkDay: "2026-12-05",
}

const LAPTOP_OK = { day: "2026-12-05", pulledAt: "2026-12-05T09:01:00+13:00", ok: true, host: "LAPTOP" }

const box = (fields: Record<string, unknown> = {}) =>
  parseBackupStatus(JSON.stringify({ ...BOX_OK, ...fields })) as BackupStatus

const laptop = (fields: Record<string, unknown> = {}) =>
  parseBackupStatus(JSON.stringify({ ...LAPTOP_OK, ...fields })) as BackupStatus

const at = (instant: Date, offsetMs: number) => new Date(instant.getTime() + offsetMs)

describe("parseBackupStatus", () => {
  it("reads a box file", () => {
    expect(parseBackupStatus(JSON.stringify({ ...BOX_OK, warnings: ["app export failed: HTTP 500"] }))).toEqual({
      kind: "box",
      ...BOX_OK,
      warnings: ["app export failed: HTTP 500"],
    })
  })

  it("reads a laptop file", () => {
    expect(parseBackupStatus(JSON.stringify(LAPTOP_OK))).toEqual({ kind: "laptop", ...LAPTOP_OK })
  })

  it("returns null for a missing or empty file", () => {
    expect(parseBackupStatus(null)).toBeNull()
    expect(parseBackupStatus(undefined)).toBeNull()
    expect(parseBackupStatus("")).toBeNull()
  })

  it("returns null for malformed JSON or a value that is not an object", () => {
    expect(parseBackupStatus('{"day": "2026-12-05", "ok": tru')).toBeNull()
    expect(parseBackupStatus("[]")).toBeNull()
    expect(parseBackupStatus("null")).toBeNull()
    expect(parseBackupStatus('"ok"')).toBeNull()
  })

  it("returns null when ok is not a boolean or neither timestamp is usable", () => {
    expect(parseBackupStatus(JSON.stringify({ ...BOX_OK, ok: "true" }))).toBeNull()
    expect(parseBackupStatus(JSON.stringify({ ...BOX_OK, finishedAt: "yesterday" }))).toBeNull()
    expect(parseBackupStatus(JSON.stringify({ ok: true, day: "2026-12-05" }))).toBeNull()
  })

  it("keeps a failed box run with an older lastOkDay, and a null lastOkDay when there never was one", () => {
    expect(box({ ok: false, lastOkDay: "2026-12-03" })).toMatchObject({ ok: false, lastOkDay: "2026-12-03" })
    expect(box({ ok: false, lastOkDay: null })).toMatchObject({ lastOkDay: null })
    expect(box({ ok: false, lastOkDay: "soon" })).toMatchObject({ lastOkDay: null })
  })

  it("drops warnings that are not strings and tolerates a missing warnings list", () => {
    expect(box({ warnings: ["one", 2, null] })).toMatchObject({ warnings: ["one"] })
    expect(parseBackupStatus(JSON.stringify({ ...BOX_OK, warnings: undefined }))).toMatchObject({ warnings: [] })
  })

  it("reads a laptop file without a usable day or host", () => {
    expect(laptop({ day: null, host: 5 })).toMatchObject({ kind: "laptop", day: null, host: "" })
  })
})

describe("aucklandDayStart", () => {
  it("is midnight in Auckland in summer and winter time", () => {
    expect(aucklandDayStart("2026-12-05").toISOString()).toBe("2026-12-04T11:00:00.000Z")
    expect(aucklandDayStart("2026-07-01").toISOString()).toBe("2026-06-30T12:00:00.000Z")
  })

  it("holds on the days daylight saving starts and ends", () => {
    expect(aucklandDayStart("2026-09-27").toISOString()).toBe("2026-09-26T12:00:00.000Z")
    expect(aucklandDayStart("2026-04-05").toISOString()).toBe("2026-04-04T11:00:00.000Z")
  })
})

describe("formatAge", () => {
  it("shows hours under two days and whole days after", () => {
    expect(formatAge(0)).toBe("<1 h")
    expect(formatAge(HOUR - 1)).toBe("<1 h")
    expect(formatAge(3 * HOUR + 59 * 60 * 1000)).toBe("3 h")
    expect(formatAge(2 * DAY - 1)).toBe("47 h")
    expect(formatAge(2 * DAY)).toBe("2 d")
  })
})

describe("backupAge", () => {
  const finished = new Date(BOX_OK.finishedAt)

  it("is bad and says none when the file is missing", () => {
    expect(backupAge(null, finished)).toEqual({ label: "none", level: "bad", since: null })
  })

  it("counts a successful box run from when it finished", () => {
    expect(backupAge(box(), at(finished, 3 * HOUR))).toEqual({ label: "3 h", level: "ok", since: finished })
  })

  it("switches the box to warn after 30 h and to bad after 54 h", () => {
    expect(backupAge(box(), at(finished, 30 * HOUR)).level).toBe("ok")
    expect(backupAge(box(), at(finished, 30 * HOUR + 1)).level).toBe("warn")
    expect(backupAge(box(), at(finished, 54 * HOUR)).level).toBe("warn")
    expect(backupAge(box(), at(finished, 54 * HOUR + 1)).level).toBe("bad")
  })

  it("is bad after a failed box run and counts from the start of the older lastOkDay", () => {
    const failed = box({ day: "2026-12-05", ok: false, lastOkDay: "2026-12-04" })
    const since = aucklandDayStart("2026-12-04")
    expect(backupAge(failed, at(since, 28 * HOUR))).toEqual({ label: "28 h", level: "bad", since })
  })

  it("counts a box run that finished on a day other than its own from lastOkDay", () => {
    const stale = box({ day: "2026-12-05", ok: true, lastOkDay: "2026-12-04" })
    expect(backupAge(stale, at(aucklandDayStart("2026-12-04"), 31 * HOUR))).toMatchObject({ level: "warn" })
  })

  it("says never when the box has failed and never succeeded", () => {
    expect(backupAge(box({ ok: false, lastOkDay: null }), finished)).toEqual({
      label: "never",
      level: "bad",
      since: null,
    })
  })

  it("counts the laptop copy from the start of the day it holds, warn after 3 days and bad after 8", () => {
    const since = aucklandDayStart(LAPTOP_OK.day)
    expect(backupAge(laptop(), at(since, 9 * HOUR))).toEqual({ label: "9 h", level: "ok", since })
    expect(backupAge(laptop(), at(since, 3 * DAY)).level).toBe("ok")
    expect(backupAge(laptop(), at(since, 3 * DAY + 1))).toMatchObject({ label: "3 d", level: "warn" })
    expect(backupAge(laptop(), at(since, 8 * DAY)).level).toBe("warn")
    expect(backupAge(laptop(), at(since, 8 * DAY + 1)).level).toBe("bad")
  })

  it("is bad after a failed laptop pull and says never without a day", () => {
    const since = aucklandDayStart(LAPTOP_OK.day)
    expect(backupAge(laptop({ ok: false }), at(since, HOUR)).level).toBe("bad")
    expect(backupAge(laptop({ ok: false, day: null }), since)).toMatchObject({ label: "never", level: "bad" })
  })

  it("treats a status from the future as just now", () => {
    expect(backupAge(box(), at(finished, -2 * HOUR))).toMatchObject({ label: "<1 h", level: "ok" })
  })
})
