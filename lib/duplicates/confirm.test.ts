import { describe, expect, it } from "vitest"
import { CONFIRM_DUPLICATE_FIELD, splitConfirmDuplicate, withConfirmDuplicate } from "@/lib/duplicates/confirm"

const form = (entries: [string, string][]) => {
  const formData = new FormData()
  for (const [key, value] of entries) formData.append(key, value)
  return formData
}

describe("splitConfirmDuplicate", () => {
  it("reads the flag and keeps it out of the form entries", () => {
    const { confirmed, entries } = splitConfirmDuplicate(
      form([
        ["merchant", "New World"],
        [CONFIRM_DUPLICATE_FIELD, "true"],
      ])
    )
    expect(confirmed).toBe(true)
    expect(entries).toEqual({ merchant: "New World" })
  })

  it("is not confirmed without the flag or with any other value", () => {
    expect(splitConfirmDuplicate(form([["merchant", "x"]])).confirmed).toBe(false)
    expect(splitConfirmDuplicate(form([[CONFIRM_DUPLICATE_FIELD, "yes"]])).confirmed).toBe(false)
  })
})

describe("withConfirmDuplicate", () => {
  it("copies the snapshot, adds the flag once and leaves the snapshot untouched", () => {
    const snapshot = form([
      ["merchant", "New World"],
      ["total", "72.61"],
    ])
    const confirmed = withConfirmDuplicate(snapshot)
    expect(confirmed.get(CONFIRM_DUPLICATE_FIELD)).toBe("true")
    expect(confirmed.get("merchant")).toBe("New World")
    expect(confirmed.get("total")).toBe("72.61")
    expect(snapshot.has(CONFIRM_DUPLICATE_FIELD)).toBe(false)
    expect(withConfirmDuplicate(confirmed).getAll(CONFIRM_DUPLICATE_FIELD)).toEqual(["true"])
  })
})
