import { describe, expect, it } from "vitest"
import { buildLabel, shortCommit, UNKNOWN_BUILD } from "./commit"

describe("shortCommit", () => {
  it("keeps a short hash", () => {
    expect(shortCommit("286a6b0")).toBe("286a6b0")
  })

  it("shortens a full hash and trims a trailing newline", () => {
    expect(shortCommit("c76190ca1d42e512f7a7f7bcee3819a209b98ae6\n")).toBe("c76190c")
  })

  it("lowercases", () => {
    expect(shortCommit("286A6B0")).toBe("286a6b0")
  })

  it("rejects empty, missing and non-hash values", () => {
    for (const value of [undefined, null, "", "   ", "abc12", "not-a-hash", "286a6b0-dirty", "g86a6b0"]) {
      expect(shortCommit(value)).toBeNull()
    }
  })
})

describe("buildLabel", () => {
  it("shows the hash or says the build is unknown", () => {
    expect(buildLabel("286a6b0")).toBe("286a6b0")
    expect(buildLabel("")).toBe(UNKNOWN_BUILD)
  })
})
