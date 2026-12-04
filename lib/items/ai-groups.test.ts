import { describe, expect, it } from "vitest"
import {
  aiGroupsToPairs,
  combineSuggestions,
  formatAIRun,
  groupingNames,
  parseAISuggestions,
  parseProductGroups,
} from "./ai-groups"
import { ProductSummary } from "./aggregate"
import { MergeSuggestion } from "./similar"

function product(name: string, overrides: Partial<ProductSummary> = {}): ProductSummary {
  return {
    key: name.toLowerCase(),
    name,
    subCategory: null,
    pack: null,
    timesBought: 1,
    distinctDays: 1,
    lastBought: new Date("2026-11-01T00:00:00Z"),
    spent: [],
    stores: [],
    bestPrice: null,
    cheapest: null,
    ...overrides,
  }
}

const products = [
  product("Anchor Blue Milk", { timesBought: 5 }),
  product("Anchr Blue Milk", { timesBought: 1 }),
  product("Blue Milk Anchor", { timesBought: 2 }),
  product("Watties Baked Beans", { timesBought: 3 }),
  product("Baked Beans", { timesBought: 1 }),
  product("Pump|Water 750ml", { timesBought: 1 }),
  product("Pump Water", { timesBought: 4 }),
]

const ai = (a: string, b: string): MergeSuggestion => ({ a, b, score: 1, reason: "AI" })

describe("aiGroupsToPairs", () => {
  it("pairs the most bought known member with every other member", () => {
    const pairs = aiGroupsToPairs(
      [{ canonical: "Anchor Blue Milk", members: ["Anchr Blue Milk", "Blue Milk Anchor", "Anchor Blue Milk"] }],
      products
    )
    expect(pairs).toEqual([ai("anchor blue milk", "blue milk anchor"), ai("anchor blue milk", "anchr blue milk")])
  })

  it("matches names case- and space-insensitively and drops unknown names", () => {
    const pairs = aiGroupsToPairs(
      [{ canonical: "Baked Beans Watties", members: ["  watties   BAKED beans ", "Baked Beans", "Heinz Beans"] }],
      products
    )
    expect(pairs).toEqual([ai("watties baked beans", "baked beans")])
  })

  it("uses a known canonical name even when the members leave it out", () => {
    expect(aiGroupsToPairs([{ canonical: "Pump Water", members: ["Pump|Water 750ml"] }], products)).toEqual([
      ai("pump water", "pump|water 750ml"),
    ])
  })

  it("drops groups with fewer than two known members, and empty groups", () => {
    const pairs = aiGroupsToPairs(
      [
        { canonical: "Heinz Beans", members: ["Heinz Beans", "Baked Beans"] },
        { canonical: "", members: [] },
        { canonical: "Baked Beans", members: ["Baked Beans", "baked beans"] },
      ],
      products
    )
    expect(pairs).toEqual([])
  })

  it("skips dismissed pairs and pairs the rules already suggest, in either order", () => {
    const groups = [
      { canonical: "Anchor Blue Milk", members: ["Anchor Blue Milk", "Anchr Blue Milk", "Blue Milk Anchor"] },
    ]
    const pairs = aiGroupsToPairs(
      groups,
      products,
      [["anchr blue milk", "anchor blue milk"]],
      [{ a: "blue milk anchor", b: "anchor blue milk" }]
    )
    expect(pairs).toEqual([])
  })

  it("lists a pair once when two groups repeat it", () => {
    const pairs = aiGroupsToPairs(
      [
        { canonical: "Baked Beans", members: ["Baked Beans", "Watties Baked Beans"] },
        { canonical: "Watties Baked Beans", members: ["Watties Baked Beans", "Baked Beans"] },
      ],
      products
    )
    expect(pairs).toEqual([ai("watties baked beans", "baked beans")])
  })
})

describe("parseProductGroups", () => {
  it("keeps string members and drops malformed groups", () => {
    expect(
      parseProductGroups({
        groups: [
          { canonical: "A", members: ["A", 3, "B"] },
          { canonical: 7, members: ["C"] },
          { canonical: "D" },
          "junk",
        ],
      })
    ).toEqual([
      { canonical: "A", members: ["A", "B"] },
      { canonical: "", members: ["C"] },
    ])
  })

  it("returns no groups for output without a groups array", () => {
    expect(parseProductGroups(null)).toEqual([])
    expect(parseProductGroups({ groups: "x" })).toEqual([])
    expect(parseProductGroups([])).toEqual([])
  })
})

describe("parseAISuggestions", () => {
  const valid = {
    createdAt: "2026-12-05T01:00:00.000Z",
    tokensUsed: 1234,
    pairs: [ai("anchor blue milk", "anchr blue milk")],
  }

  it("reads a stored run", () => {
    expect(parseAISuggestions(JSON.stringify(valid))).toEqual(valid)
  })

  it("rejects malformed JSON and wrong shapes", () => {
    expect(parseAISuggestions(null)).toBeNull()
    expect(parseAISuggestions(undefined)).toBeNull()
    expect(parseAISuggestions("")).toBeNull()
    expect(parseAISuggestions("{not json")).toBeNull()
    expect(parseAISuggestions("[]")).toBeNull()
    expect(parseAISuggestions(JSON.stringify({ ...valid, createdAt: 5 }))).toBeNull()
    expect(parseAISuggestions(JSON.stringify({ ...valid, createdAt: "yesterday" }))).toBeNull()
    expect(parseAISuggestions(JSON.stringify({ ...valid, pairs: {} }))).toBeNull()
  })

  it("drops bad and duplicate pairs and defaults a missing token count", () => {
    const stored = {
      createdAt: valid.createdAt,
      pairs: [
        { a: "x", b: "y", score: 0.2, reason: "similar" },
        { a: "y", b: "x" },
        { a: "x", b: "x" },
        { a: "x", b: 3 },
        { a: "", b: "z" },
        "junk",
        { a: "a|b", b: "c" },
      ],
    }
    expect(parseAISuggestions(JSON.stringify(stored))).toEqual({
      createdAt: valid.createdAt,
      tokensUsed: 0,
      pairs: [ai("x", "y"), ai("a|b", "c")],
    })
  })
})

describe("combineSuggestions", () => {
  it("appends AI pairs the rules and the dismissed list do not already cover", () => {
    const rules: MergeSuggestion[] = [{ a: "a", b: "b", score: 0.8, reason: "similar" }]
    const combined = combineSuggestions(rules, [ai("b", "a"), ai("c", "d"), ai("e", "f")], [["f", "e"]])
    expect(combined).toEqual([...rules, ai("c", "d")])
  })
})

describe("groupingNames", () => {
  it("keeps the most bought names under the cap, sorted alphabetically", () => {
    expect(groupingNames(products, 3)).toEqual(["Anchor Blue Milk", "Pump Water", "Watties Baked Beans"])
    expect(groupingNames([])).toEqual([])
  })
})

describe("formatAIRun", () => {
  it("shows the Auckland date and the tokens used", () => {
    expect(formatAIRun({ createdAt: "2026-12-05T12:30:00.000Z", tokensUsed: 12345 })).toBe(
      "AI pass on 6 Dec 2026, 12,345 tokens"
    )
  })
})
