type Primitive = string | number | boolean

function isPrimitive(value: unknown): value is Primitive {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean"
}

function plural(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? "" : "s"}`
}

export function formatExtraCell(value: unknown): string {
  if (value === null || value === undefined) return ""
  if (isPrimitive(value)) return String(value)
  if (Array.isArray(value)) return value.length ? plural(value.length, "item") : ""
  if (value instanceof Date) return value.toISOString()
  if (typeof value === "object") {
    const count = Object.keys(value).length
    return count ? plural(count, "field") : ""
  }
  return ""
}

export function toCsvValue(value: unknown): unknown {
  if (value === null || value === undefined || isPrimitive(value) || value instanceof Date) return value
  // a list of plain values keeps the old comma-joined output (files)
  if (Array.isArray(value) && value.every(isPrimitive)) return value.join(",")
  if (typeof value === "object") return JSON.stringify(value)
  return String(value)
}
