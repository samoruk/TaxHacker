import { describe, expect, it } from "vitest"
import { ProductSummary } from "./aggregate"
import { addDismissed, describeSuggestions, nameTokens, pairId, parseDismissed, suggestMerges } from "./similar"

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

const keys = (pairs: { a: string; b: string }[]) => pairs.map(({ a, b }) => [a, b])

describe("nameTokens", () => {
  it("drops stop words and pack tokens", () => {
    expect([...nameTokens("Anchor Blue Milk 2L")]).toEqual(["anchor", "blue", "milk"])
    expect([...nameTokens("Coke 6x330ml & Lime 12pk")]).toEqual(["coke", "lime"])
    expect([...nameTokens("Eggs Free Range 12s Dozen")]).toEqual(["eggs", "free", "range"])
    expect([...nameTokens("500 g")]).toEqual([])
  })
})

describe("suggestMerges", () => {
  it("pairs names whose tokens overlap by a Jaccard of at least 0.6", () => {
    const pairs = suggestMerges([
      product("Anchor Blue Milk"),
      product("Anchor Blue Top Milk"),
      product("Watties Baked Beans"),
    ])
    expect(pairs).toEqual([{ a: "anchor blue milk", b: "anchor blue top milk", score: 0.75, reason: "similar" }])
  })

  it("does not pair names below the Jaccard threshold without containment", () => {
    expect(suggestMerges([product("Greek Yoghurt Natural"), product("Greek Feta Cheese")])).toEqual([])
  })

  it("pairs a name whose tokens contain the other", () => {
    expect(suggestMerges([product("Bananas"), product("Bananas Cavendish Organic")])).toEqual([
      { a: "bananas", b: "bananas cavendish organic", score: 0.33, reason: "contains" },
    ])
  })

  it("does not pair different pack sizes of the same unit or different units", () => {
    const litre = product("Milk Standard", { pack: { packSize: 1000, packUnit: "ml" } })
    const twoLitre = product("Milk Standard Lite", { pack: { packSize: 2000, packUnit: "ml" } })
    const each = product("Milk Standard Blue", { pack: { packSize: 1, packUnit: "each" } })
    expect(suggestMerges([litre, twoLitre])).toEqual([])
    expect(suggestMerges([litre, each])).toEqual([])
  })

  it("pairs when one pack or one size is unknown", () => {
    const sized = product("Rolled Oats", { pack: { packSize: 750, packUnit: "g" } })
    expect(suggestMerges([sized, product("Rolled Oats Whole")])).toHaveLength(1)
    expect(
      suggestMerges([sized, product("Rolled Oats Whole", { pack: { packSize: null, packUnit: "g" } })])
    ).toHaveLength(1)
  })

  it("does not pair different sub-categories but pairs when one is unknown", () => {
    const frozen = product("Mixed Berries", { subCategory: "frozen" })
    expect(suggestMerges([frozen, product("Mixed Berries Fresh", { subCategory: "fresh produce" })])).toEqual([])
    expect(suggestMerges([frozen, product("Mixed Berries Fresh")])).toHaveLength(1)
    expect(suggestMerges([frozen, product("Mixed Berries Fresh", { subCategory: "frozen" })])).toHaveLength(1)
  })

  it("skips dismissed pairs in either order", () => {
    const products = [product("Bananas"), product("Bananas Organic"), product("Bananas Cavendish")]
    const pairs = suggestMerges(products, [["bananas organic", "bananas"]])
    expect(keys(pairs)).not.toContainEqual(["bananas", "bananas organic"])
    expect(keys(pairs)).toContainEqual(["bananas", "bananas cavendish"])
  })

  it("keeps each key in at most five pairs, best scores first", () => {
    const base = product("Apples", { timesBought: 10 })
    const variants = ["Royal Gala", "Braeburn", "Granny Smith", "Pink Lady", "Jazz", "Envy", "Fuji"].map((variety) =>
      product(`Apples ${variety}`)
    )
    const pairs = suggestMerges([base, ...variants])
    const withBase = pairs.filter((pair) => pair.a === "apples" || pair.b === "apples")
    expect(withBase).toHaveLength(5)
    expect(withBase.slice(0, 5).map((pair) => pair.score)).toEqual([0.5, 0.5, 0.5, 0.5, 0.33])
    for (let index = 1; index < pairs.length; index++) {
      expect(pairs[index - 1].score).toBeGreaterThanOrEqual(pairs[index].score)
    }
    const counts = new Map<string, number>()
    for (const { a, b } of pairs) for (const key of [a, b]) counts.set(key, (counts.get(key) ?? 0) + 1)
    expect(Math.max(...counts.values())).toBeLessThanOrEqual(5)
  })

  it("puts the name bought more often first as the one to keep", () => {
    const [pair] = suggestMerges([
      product("Tasti Muesli Bars", { timesBought: 2 }),
      product("Tasti Muesli", { timesBought: 6 }),
    ])
    expect([pair.a, pair.b]).toEqual(["tasti muesli", "tasti muesli bars"])
  })

  it("breaks a tie on times bought with the more recent purchase", () => {
    const [pair] = suggestMerges([
      product("Tasti Muesli", { lastBought: new Date("2026-10-01T00:00:00Z") }),
      product("Tasti Muesli Bars", { lastBought: new Date("2026-11-20T00:00:00Z") }),
    ])
    expect(pair.a).toBe("tasti muesli bars")
  })

  it("ignores products whose name is only a pack", () => {
    expect(suggestMerges([product("500g"), product("500 g")])).toEqual([])
  })
})

describe("parseDismissed", () => {
  it("returns nothing for garbage", () => {
    expect(parseDismissed(undefined)).toEqual([])
    expect(parseDismissed("")).toEqual([])
    expect(parseDismissed("not json")).toEqual([])
    expect(parseDismissed('{"a":"b"}')).toEqual([])
    expect(parseDismissed('[["a"],["a","b","c"],[1,2],["",""],["x","x"],null,"ab"]')).toEqual([])
  })

  it("sorts tuples and drops duplicates in either order", () => {
    expect(parseDismissed('[["milk","bread"],["bread","milk"],["eggs","apples"]]')).toEqual([
      ["bread", "milk"],
      ["apples", "eggs"],
    ])
  })

  it("keeps keys containing |", () => {
    const raw = JSON.stringify([
      ["milk|2l", "milk"],
      ["milk", "milk|2l"],
      ["a|b", "a"],
    ])
    expect(parseDismissed(raw)).toEqual([
      ["milk", "milk|2l"],
      ["a", "a|b"],
    ])
  })

  it("does not confuse pairs that join to the same text", () => {
    const pairs = parseDismissed(
      JSON.stringify([
        ["a|b", "c"],
        ["a", "b|c"],
      ])
    )
    expect(pairs).toHaveLength(2)
    expect(pairId("a|b", "c")).not.toBe(pairId("a", "b|c"))
  })
})

describe("addDismissed", () => {
  it("appends a sorted tuple that parseDismissed reads back", () => {
    const value = addDismissed(null, "milk", "anchor milk")
    expect(JSON.parse(value)).toEqual([["anchor milk", "milk"]])
    expect(parseDismissed(value)).toEqual([["anchor milk", "milk"]])
  })

  it("keeps tuples unique whichever order the pair comes in", () => {
    const once = addDismissed(JSON.stringify([["a|b", "c"]]), "c", "a|b")
    expect(JSON.parse(once)).toEqual([["a|b", "c"]])
    const twice = addDismissed(once, "d", "a|b")
    expect(JSON.parse(twice)).toEqual([
      ["a|b", "c"],
      ["a|b", "d"],
    ])
  })

  it("drops garbage already stored and ignores an empty or self pair", () => {
    const stored = JSON.stringify([["b", "a"], "junk", ["x"], ["a", "b"]])
    expect(JSON.parse(addDismissed(stored, "a", "a"))).toEqual([["a", "b"]])
    expect(JSON.parse(addDismissed("not json", "", "b"))).toEqual([])
  })

  it("makes suggestMerges skip the pair", () => {
    const products = [product("Anchor Blue Milk"), product("Anchor Blue Top Milk")]
    const dismissed = parseDismissed(addDismissed(null, "anchor blue top milk", "anchor blue milk"))
    expect(suggestMerges(products, dismissed)).toEqual([])
  })
})

describe("describeSuggestions", () => {
  it("adds names, packs, stores and times bought, and skips unknown keys", () => {
    const store = (merchant: string) => ({ merchant }) as ProductSummary["stores"][number]
    const products = [
      product("Anchor Blue Milk", {
        pack: { packSize: 2000, packUnit: "ml" },
        stores: [store("New World"), store("New World"), store("")],
        timesBought: 4,
      }),
      product("Anchor Blue Top Milk", { pack: { packSize: null, packUnit: "ml" } }),
    ]
    const views = describeSuggestions(products, [
      { a: "anchor blue milk", b: "anchor blue top milk", score: 0.75, reason: "similar" },
      { a: "anchor blue milk", b: "gone", score: 0.8, reason: "similar" },
    ])
    expect(views).toEqual([
      {
        id: pairId("anchor blue milk", "anchor blue top milk"),
        a: { key: "anchor blue milk", name: "Anchor Blue Milk", pack: "2 L", stores: ["New World"], timesBought: 4 },
        b: { key: "anchor blue top milk", name: "Anchor Blue Top Milk", pack: null, stores: [], timesBought: 1 },
        score: 0.75,
        reason: "similar",
      },
    ])
  })
})
