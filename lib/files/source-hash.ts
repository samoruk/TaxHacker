const SHA256_HEX = /^[0-9a-f]{64}$/

export function sourceHashOf(metadata: unknown): string | null {
  if (typeof metadata !== "object" || metadata === null || Array.isArray(metadata)) return null
  const value = (metadata as Record<string, unknown>).sourceHash
  return typeof value === "string" && SHA256_HEX.test(value) ? value : null
}
