import { describe, expect, it } from "vitest"
import { formatExtraCell, toCsvValue } from "@/lib/transactions/extra-values"

describe("formatExtraCell", () => {
  it("shows plain values as text", () => {
    expect(formatExtraCell("abc")).toBe("abc")
    expect(formatExtraCell(12.5)).toBe("12.5")
    expect(formatExtraCell(0)).toBe("0")
    expect(formatExtraCell(false)).toBe("false")
  })

  it("shows nothing for missing values", () => {
    expect(formatExtraCell(null)).toBe("")
    expect(formatExtraCell(undefined)).toBe("")
  })

  it("summarises line items instead of rendering objects", () => {
    expect(formatExtraCell([{ name: "Milk", total: 350 }, { name: "Bread" }, { name: "Eggs" }])).toBe("3 items")
    expect(formatExtraCell([{ name: "Milk" }])).toBe("1 item")
    expect(formatExtraCell([])).toBe("")
  })

  it("summarises other objects by key count", () => {
    expect(formatExtraCell({ a: 1, b: { c: 2 } })).toBe("2 fields")
    expect(formatExtraCell({ a: 1 })).toBe("1 field")
    expect(formatExtraCell({})).toBe("")
  })
})

describe("toCsvValue", () => {
  it("leaves plain values, dates and nulls untouched", () => {
    const date = new Date("2025-04-12T00:00:00Z")
    expect(toCsvValue("x")).toBe("x")
    expect(toCsvValue(-3.5)).toBe(-3.5)
    expect(toCsvValue(true)).toBe(true)
    expect(toCsvValue(null)).toBeNull()
    expect(toCsvValue(undefined)).toBeUndefined()
    expect(toCsvValue(date)).toBe(date)
  })

  it("joins a list of plain values like before", () => {
    expect(toCsvValue(["a", "b"])).toBe("a,b")
    expect(toCsvValue([])).toBe("")
  })

  it("serialises structured values as JSON, never [object Object]", () => {
    const items = [{ name: "Milk", total: 350 }]
    expect(toCsvValue(items)).toBe('[{"name":"Milk","total":350}]')
    expect(toCsvValue({ a: 1 })).toBe('{"a":1}')
    expect(String(toCsvValue([{ a: 1 }, "b"]))).not.toContain("[object Object]")
  })
})
