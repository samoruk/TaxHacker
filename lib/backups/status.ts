const TIME_ZONE = "Pacific/Auckland"
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

const THRESHOLDS = {
  box: { warn: 30 * HOUR, bad: 54 * HOUR },
  laptop: { warn: 3 * DAY, bad: 8 * DAY },
}

export type BoxBackupStatus = {
  kind: "box"
  day: string
  finishedAt: string
  ok: boolean
  warnings: string[]
  lastOkDay: string | null
}

// day is the newest backup day the laptop holds
export type LaptopBackupStatus = {
  kind: "laptop"
  day: string | null
  pulledAt: string
  ok: boolean
  host: string
}

export type BackupStatus = BoxBackupStatus | LaptopBackupStatus

export type BackupAgeLevel = "ok" | "warn" | "bad"

export type BackupAge = { label: string; level: BackupAgeLevel; since: Date | null }

function isDay(value: unknown): value is string {
  return typeof value === "string" && DAY_PATTERN.test(value)
}

function isInstant(value: unknown): value is string {
  return typeof value === "string" && !Number.isNaN(Date.parse(value))
}

export function parseBackupStatus(json: string | null | undefined): BackupStatus | null {
  if (!json) return null
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    return null
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  if (typeof record.ok !== "boolean") return null

  if (isInstant(record.finishedAt) && isDay(record.day)) {
    const warnings = Array.isArray(record.warnings)
      ? record.warnings.filter((warning): warning is string => typeof warning === "string")
      : []
    return {
      kind: "box",
      day: record.day,
      finishedAt: record.finishedAt,
      ok: record.ok,
      warnings,
      lastOkDay: isDay(record.lastOkDay) ? record.lastOkDay : null,
    }
  }
  if (isInstant(record.pulledAt)) {
    return {
      kind: "laptop",
      day: isDay(record.day) ? record.day : null,
      pulledAt: record.pulledAt,
      ok: record.ok,
      host: typeof record.host === "string" ? record.host : "",
    }
  }
  return null
}

function aucklandOffset(instant: number): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TIME_ZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instant))
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value)
  const wall = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"))
  return wall - Math.floor(instant / 1000) * 1000
}

export function aucklandDayStart(day: string): Date {
  const [year, month, date] = day.split("-").map(Number)
  const wall = Date.UTC(year, month - 1, date)
  // second pass settles the offset when the first guess lands on the other side of a DST change
  const first = wall - aucklandOffset(wall)
  return new Date(wall - aucklandOffset(first))
}

// a day alone counts from its Auckland midnight, so the age errs old rather than young
function goodSince(status: BackupStatus): Date | null {
  if (status.kind === "box") {
    if (status.ok && status.lastOkDay === status.day) return new Date(status.finishedAt)
    return status.lastOkDay ? aucklandDayStart(status.lastOkDay) : null
  }
  return status.day ? aucklandDayStart(status.day) : null
}

export function formatAge(ms: number): string {
  if (ms < HOUR) return "<1 h"
  if (ms < 2 * DAY) return `${Math.floor(ms / HOUR)} h`
  return `${Math.floor(ms / DAY)} d`
}

export function backupAge(status: BackupStatus | null, now: Date): BackupAge {
  if (!status) return { label: "none", level: "bad", since: null }
  const since = goodSince(status)
  if (!since) return { label: "never", level: "bad", since: null }
  const age = Math.max(0, now.getTime() - since.getTime())
  const limits = THRESHOLDS[status.kind]
  const level: BackupAgeLevel = !status.ok || age > limits.bad ? "bad" : age > limits.warn ? "warn" : "ok"
  return { label: formatAge(age), level, since }
}
