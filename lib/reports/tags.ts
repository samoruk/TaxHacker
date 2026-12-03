export const REPORT_TAG_MAX_LENGTH = 40
export const REPORT_TAGS_MAX = 20

export type TagCount = { tag: string; count: number }

// a comma separates tags both in a typed string and inside array items, so "a, b" in one field is two tags
export function normalizeTags(input: string[] | string): string[] {
  const parts = (Array.isArray(input) ? input : [input]).flatMap((value) => String(value ?? "").split(","))
  const tags: string[] = []
  for (const part of parts) {
    const tag = part.trim().toLowerCase().replace(/\s+/g, " ").slice(0, REPORT_TAG_MAX_LENGTH).trim()
    if (!tag || tags.includes(tag)) continue
    tags.push(tag)
    if (tags.length === REPORT_TAGS_MAX) break
  }
  return tags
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
