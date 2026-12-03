import { stripNul } from "./decode"

export const REPORT_TAG_MAX_LENGTH = 40
export const REPORT_TAGS_MAX = 20

export type TagCount = { tag: string; count: number }

// a comma separates tags both in a typed string and inside array items, so "a, b" in one field is two tags
export function normalizeTags(input: string[] | string, max = REPORT_TAGS_MAX): string[] {
  const parts = (Array.isArray(input) ? input : [input]).flatMap((value) => String(value ?? "").split(","))
  const tags: string[] = []
  for (const part of parts) {
    const tag = stripNul(part).trim().toLowerCase().replace(/\s+/g, " ").slice(0, REPORT_TAG_MAX_LENGTH).trim()
    if (!tag || tags.includes(tag)) continue
    tags.push(tag)
    if (tags.length === max) break
  }
  return tags
}

export type TagChanges = { add?: string[]; remove?: string[] }

// applied to the tags the row holds at write time, so edits from two tabs merge instead of overwriting each other
export function applyTagChanges(current: string[], { add = [], remove = [] }: TagChanges): string[] {
  const removed = new Set([...remove.map((tag) => tag.trim()), ...normalizeTags(remove)])
  return normalizeTags([...current.filter((tag) => !removed.has(tag)), ...add])
}

// null when the cap would drop a tag the change adds, so the caller reports the limit instead of a save it did not make
export function applyTagChangesWithinLimit(current: string[], changes: TagChanges): string[] | null {
  const next = applyTagChanges(current, changes)
  // one past the cap is enough: a next list never holds more than the cap, so that addition alone refuses the change
  const added = normalizeTags(changes.add ?? [], REPORT_TAGS_MAX + 1)
  return added.every((tag) => next.includes(tag)) ? next : null
}

export function countTags(reports: { tags: string[] }[]): TagCount[] {
  const counts = new Map<string, number>()
  for (const report of reports) {
    for (const tag of new Set(report.tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1)
  }
  return [...counts]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0))
}

// tags of other reports for the editor: not on this report yet, prefix matches first, then by how often they are used
export function tagSuggestions(all: TagCount[], current: string[], input: string, limit = 8): string[] {
  const query = input.trim().toLowerCase().replace(/\s+/g, " ")
  const candidates = all.map(({ tag }) => tag).filter((tag) => !current.includes(tag) && tag.includes(query))
  const prefixed = candidates.filter((tag) => tag.startsWith(query))
  const others = candidates.filter((tag) => !tag.startsWith(query))
  return [...prefixed, ...others].slice(0, Math.max(0, limit))
}
