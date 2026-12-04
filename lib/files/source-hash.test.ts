import { describe, expect, it } from "vitest"
import { sourceHashOf } from "./source-hash"

const HASH = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"

describe("sourceHashOf", () => {
  it("returns a valid lowercase sha256 hex", () => {
    expect(sourceHashOf({ size: 1234, sourceHash: HASH })).toBe(HASH)
  })

  it("returns null when the key is missing", () => {
    expect(sourceHashOf({ size: 1234 })).toBeNull()
    expect(sourceHashOf({})).toBeNull()
  })

  it("returns null for a hash of the wrong length", () => {
    expect(sourceHashOf({ sourceHash: HASH.slice(0, 63) })).toBeNull()
    expect(sourceHashOf({ sourceHash: `${HASH}0` })).toBeNull()
    expect(sourceHashOf({ sourceHash: "" })).toBeNull()
  })

  it("returns null for an upper-case or non-hex string", () => {
    expect(sourceHashOf({ sourceHash: HASH.toUpperCase() })).toBeNull()
    expect(sourceHashOf({ sourceHash: `${HASH.slice(0, 63)}g` })).toBeNull()
    expect(sourceHashOf({ sourceHash: ` ${HASH.slice(1)}` })).toBeNull()
  })

  it("returns null for a non-string sourceHash", () => {
    expect(sourceHashOf({ sourceHash: 42 })).toBeNull()
    expect(sourceHashOf({ sourceHash: null })).toBeNull()
  })

  it("returns null for non-object metadata", () => {
    expect(sourceHashOf(null)).toBeNull()
    expect(sourceHashOf(undefined)).toBeNull()
    expect(sourceHashOf([HASH])).toBeNull()
    expect(sourceHashOf(HASH)).toBeNull()
    expect(sourceHashOf(7)).toBeNull()
  })
})
