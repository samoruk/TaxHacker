import { HealthCheck, HealthCheckId, HealthDetail, HealthLink } from "@/lib/health/checks"

export const HEALTH_DETAIL_LIMIT = 10
const BADGE_MAX = 99

const FIX_LABELS: Record<HealthCheckId, string> = {
  mismatch: "Show these receipts",
  "orphan-files": "Open the files",
  "odd-dates": "Open the receipts",
  "unsorted-waiting": "Open Unsorted",
  "small-gap": "Show these receipts",
  "merchant-variants": "Search each spelling",
  duplicates: "Review them on Items",
  "other-items": "Open Items",
  "missing-unit-price": "Rebuild item data in Settings → Backups",
}

export type HealthSections = {
  problems: HealthCheck[]
  info: HealthCheck[]
  clear: HealthCheck[]
  problemCount: number
}

// checks at zero are named once in the all-clear line instead of getting an empty card each
export function healthSections(checks: HealthCheck[]): HealthSections {
  const found = checks.filter((check) => check.count > 0)
  const clear = checks.filter((check) => check.count <= 0)
  const problems = found.filter((check) => check.level === "problem")
  return {
    problems,
    info: found.filter((check) => check.level === "info"),
    clear: [...clear.filter((check) => check.level === "problem"), ...clear.filter((check) => check.level === "info")],
    problemCount: problems.reduce((sum, check) => sum + check.count, 0),
  }
}

export function fixLink(check: HealthCheck): HealthLink | null {
  return check.href ? { label: FIX_LABELS[check.id], href: check.href } : null
}

export function visibleDetails(
  details: HealthDetail[] | undefined,
  limit: number = HEALTH_DETAIL_LIMIT
): { shown: HealthDetail[]; more: number } {
  const all = details ?? []
  const shown = all.slice(0, Math.max(0, limit))
  return { shown, more: all.length - shown.length }
}

export function healthBadge(count: number | null | undefined): string | null {
  if (typeof count !== "number" || !Number.isFinite(count) || count <= 0) return null
  return count > BADGE_MAX ? `${BADGE_MAX}+` : String(Math.round(count))
}

// file previews are a route handler, not an app page, so they open outside the client router
export function isFileLink(href: string): boolean {
  return href.startsWith("/files/")
}
