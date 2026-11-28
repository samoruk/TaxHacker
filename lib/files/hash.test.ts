import { describe, expect, it } from "vitest"
import { sha256Hex } from "./hash"

describe("sha256Hex", () => {
  it("hashes a known vector", () => {
    expect(sha256Hex(new TextEncoder().encode("abc"))).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
    )
  })

  it("hashes an empty buffer", () => {
    expect(sha256Hex(Buffer.alloc(0))).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855")
  })

  it("gives the same hash for a Buffer and a Uint8Array with the same bytes", () => {
    const bytes = new Uint8Array([1, 2, 3, 255])
    expect(sha256Hex(Buffer.from(bytes))).toBe(sha256Hex(bytes))
    expect(sha256Hex(bytes)).toHaveLength(64)
  })
})
