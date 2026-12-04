export const UNKNOWN_BUILD = "build unknown"

export function shortCommit(raw: string | undefined | null): string | null {
  const value = (raw ?? "").trim().toLowerCase()
  return /^[0-9a-f]{7,40}$/.test(value) ? value.slice(0, 7) : null
}

export function buildLabel(raw: string | undefined | null): string {
  return shortCommit(raw) ?? UNKNOWN_BUILD
}
