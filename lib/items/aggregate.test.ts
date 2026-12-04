import { describe, expect, it } from "vitest"
import {
  aggregateProducts,
  decodeProductSegment,
  encodeProductSegment,
  filterProducts,
  formatMoney,
  formatUnitPrice,
  itemProductKey,
  planRename,
  ProductItemRow,
  productHistory,
  productPath,
  recentProductNames,
  resolveProductKey,
  sortProductsBySpend,
  storeGroups,
} from "./aggregate"

let counter = 0

function row(overrides: Partial<ProductItemRow>): ProductItemRow {
  counter++
  return {
    id: `i${counter}`,
    transactionId: `t${counter}`,
    name: "ITEM",
    productName: null,
    quantity: 1,
    unit: null,
    unitPrice: null,
    total: 100,
    packSize: null,
    packUnit: null,
    subCategory: null,
    merchant: "New World",
    issuedAt: new Date("2026-01-01T00:00:00Z"),
    currencyCode: "NZD",
    type: "expense",
    ...overrides,
  }
}

const day = (iso: string) => new Date(`${iso}T00:00:00Z`)

const raspberries = (merchant: string, total: number, date: string, extra: Partial<ProductItemRow> = {}) =>
  row({
    name: "RASPBERRIES 125G",
    productName: "Raspberries",
    total,
    unitPrice: total,
    packSize: 125,
    packUnit: "g",
    merchant,
    issuedAt: day(date),
    ...extra,
  })

describe("aggregateProducts", () => {
  it("returns nothing for no rows", () => {
    expect(aggregateProducts([])).toEqual([])
  })

  it("records the dominant sub-category and pack, ties going to the most recent", () => {
    const [product] = aggregateProducts([
      raspberries("New World", 699, "2026-01-02", { subCategory: "fresh produce" }),
      raspberries("New World", 699, "2026-01-03", { subCategory: "Vegetables", packSize: 250 }),
      raspberries("New World", 699, "2026-01-04", { subCategory: "frozen", packSize: 250 }),
      raspberries("New World", 699, "2026-01-05", { subCategory: null, packSize: 250 }),
    ])
    expect(product.subCategory).toBe("fresh produce")
    expect(product.pack).toEqual({ packSize: 250, packUnit: "g" })

    const [tied] = aggregateProducts([
      raspberries("New World", 699, "2026-01-02", { subCategory: "frozen", packSize: 250 }),
      raspberries("New World", 699, "2026-01-03", { subCategory: "deli", packSize: 125 }),
    ])
    expect(tied.subCategory).toBe("deli")
    expect(tied.pack).toEqual({ packSize: 125, packUnit: "g" })
  })

  it("leaves sub-category and pack null when no row has them, and keeps an unknown size", () => {
    const [plain] = aggregateProducts([row({ name: "BREAD" })])
    expect(plain.subCategory).toBeNull()
    expect(plain.pack).toBeNull()
    const [sizeless] = aggregateProducts([row({ name: "EGGS", packUnit: "each", packSize: null })])
    expect(sizeless.pack).toEqual({ packSize: null, packUnit: "each" })
  })

  it("does not take the sub-category of a discount line", () => {
    const [product] = aggregateProducts([
      row({ name: "CHEESE", subCategory: "dairy & eggs" }),
      row({ name: "CHEESE", subCategory: "discount", total: -100 }),
      row({ name: "CHEESE", subCategory: "discount", total: -100 }),
    ])
    expect(product.subCategory).toBe("dairy & eggs")
  })

  it("compares two stores and picks the cheapest by last price per kg", () => {
    const [product] = aggregateProducts([
      raspberries("New World Thorndon", 699, "2026-01-02"),
      raspberries("PAK'nSAVE Petone", 549, "2026-01-05"),
      raspberries("PAK'nSAVE Petone", 499, "2026-01-12"),
      raspberries("New World Thorndon", 649, "2026-01-12"),
    ])
    expect(product.key).toBe("raspberries")
    expect(product.name).toBe("Raspberries")
    expect(product.timesBought).toBe(4)
    expect(product.distinctDays).toBe(3)
    expect(product.lastBought).toEqual(day("2026-01-12"))
    expect(product.spent).toEqual([{ currencyCode: "NZD", cents: 2396 }])
    expect(product.stores).toHaveLength(2)

    const paknsave = product.stores.find((store) => store.merchant === "PAK'nSAVE Petone")
    expect(paknsave).toMatchObject({
      per: "kg",
      purchases: 2,
      lastPrice: 3992,
      minPrice: 3992,
      avgPrice: 4192,
      lastPackPrice: 499,
      lastPack: "125 g",
    })
    expect(product.cheapest?.merchant).toBe("PAK'nSAVE Petone")
  })

  it("groups store spellings case- and space-insensitively and shows the latest spelling", () => {
    const [product] = aggregateProducts([
      raspberries("NEW WORLD  thorndon", 699, "2026-01-02"),
      raspberries("New World Thorndon", 649, "2026-01-09"),
    ])
    expect(product.stores).toHaveLength(1)
    expect(product.stores[0].merchant).toBe("New World Thorndon")
  })

  it("keeps mixed pack sizes in one dimension with a weighted average, and an unknown pack apart", () => {
    const milk = (packSize: number | null, total: number, date: string) =>
      row({
        name: "ANCHOR MILK",
        productName: "Anchor Milk",
        total,
        packSize,
        packUnit: packSize ? "ml" : null,
        issuedAt: day(date),
      })
    const [product] = aggregateProducts([
      milk(2000, 450, "2026-02-01"),
      milk(1000, 300, "2026-02-03"),
      milk(null, 400, "2026-02-04"),
    ])
    const priced = product.stores.find((store) => store.per === "L")
    expect(priced).toMatchObject({ purchases: 2, lastPrice: 300, minPrice: 225, avgPrice: 250, lastPack: "1 L" })
    const unknown = product.stores.find((store) => store.per === null)
    expect(unknown).toMatchObject({ purchases: 1, lastPrice: null, minPrice: null, avgPrice: null, lastPackPrice: 400 })
    expect(product.bestPrice?.per).toBe("L")
    expect(product.cheapest).toBeNull()
  })

  it("ignores discount and zero lines", () => {
    const products = aggregateProducts([
      raspberries("New World", 699, "2026-01-02"),
      raspberries("New World", -150, "2026-01-02"),
      raspberries("New World", 0, "2026-01-03"),
      row({ name: "SAVINGS", total: -200 }),
    ])
    expect(products).toHaveLength(1)
    expect(products[0].timesBought).toBe(1)
    expect(products[0].spent).toEqual([{ currencyCode: "NZD", cents: 699 }])
    expect(products[0].stores[0]).toMatchObject({ lastPrice: 5592, minPrice: 5592 })
  })

  it("never compares prices across currencies", () => {
    const [product] = aggregateProducts([
      raspberries("Woolworths Sydney", 300, "2026-03-01", { currencyCode: "AUD" }),
      raspberries("New World", 699, "2026-03-02"),
      raspberries("PAK'nSAVE", 599, "2026-03-03"),
    ])
    expect(product.spent).toEqual([
      { currencyCode: "NZD", cents: 1298 },
      { currencyCode: "AUD", cents: 300 },
    ])
    expect(product.stores.find((store) => store.currencyCode === "AUD")?.lastPrice).toBe(2400)
    expect(product.cheapest).toMatchObject({ merchant: "PAK'nSAVE", currencyCode: "NZD" })
  })

  it("falls back to the normalised item name when no product name is stored", () => {
    const products = aggregateProducts([
      row({ name: "RASPBERRIES 125G", productName: null }),
      row({ name: "raspberries", productName: "  Raspberries " }),
    ])
    expect(products).toHaveLength(1)
    expect(products[0].timesBought).toBe(2)
  })

  it("has no cheapest store when no row has a known pack", () => {
    const [product] = aggregateProducts([row({ name: "MYSTERY", total: 500 })])
    expect(product.bestPrice).toBeNull()
    expect(product.cheapest).toBeNull()
    expect(product.stores[0].lastPackPrice).toBe(500)
  })

  it("labels no store cheapest when only one store has a comparable price", () => {
    const [product] = aggregateProducts([
      raspberries("PAK'nSAVE", 499, "2026-01-02"),
      raspberries("PAK'nSAVE", 549, "2026-01-09"),
      raspberries("Farro", 999, "2026-01-10", { packSize: null, packUnit: null }),
    ])
    expect(product.bestPrice).toMatchObject({ merchant: "PAK'nSAVE", lastPrice: 4392 })
    expect(product.cheapest).toBeNull()
  })

  it("does not count a store priced in another currency or dimension as a second store", () => {
    const [product] = aggregateProducts([
      raspberries("PAK'nSAVE", 499, "2026-01-02"),
      raspberries("PAK'nSAVE", 499, "2026-01-09"),
      raspberries("Woolworths Sydney", 300, "2026-01-03", { currencyCode: "AUD" }),
    ])
    expect(product.bestPrice?.merchant).toBe("PAK'nSAVE")
    expect(product.cheapest).toBeNull()
  })

  it("treats a chain and its branch as one store when both names occur", () => {
    const products = aggregateProducts([
      raspberries("New World", 699, "2026-01-02"),
      raspberries("New World Stonefields", 649, "2026-01-09"),
      raspberries("PAK'nSAVE", 599, "2026-01-10"),
    ])
    const [product] = products
    expect(product.stores.map((store) => [store.storeKey, store.merchant, store.purchases])).toEqual([
      ["new world", "New World", 2],
      ["pak'nsave", "PAK'nSAVE", 1],
    ])
    expect(product.cheapest?.merchant).toBe("PAK'nSAVE")
  })

  it("groups a branch under a chain name seen on another product", () => {
    const products = aggregateProducts([
      row({ name: "BREAD", productName: "Bread", merchant: "New World" }),
      raspberries("New World Stonefields", 649, "2026-01-09"),
      raspberries("New World Remuera", 699, "2026-01-10"),
    ])
    const product = products.find((entry) => entry.key === "raspberries")
    expect(product?.stores).toHaveLength(1)
    expect(product?.stores[0]).toMatchObject({ storeKey: "new world", merchant: "New World Remuera", purchases: 2 })
  })
})

describe("storeGroups", () => {
  it("maps a branch to the shortest chain name that is a word prefix of it", () => {
    const groups = storeGroups(["New World", "New World Stonefields", "new world stonefields north", "PAK'nSAVE"])
    expect(groups.get("new world stonefields")).toBe("new world")
    expect(groups.get("new world stonefields north")).toBe("new world")
    expect(groups.get("new world")).toBe("new world")
    expect(groups.get("pak'nsave")).toBe("pak'nsave")
  })

  it("keeps two branches apart when the chain name never occurs alone", () => {
    const groups = storeGroups(["New World Stonefields", "New World Remuera"])
    expect(groups.get("new world stonefields")).toBe("new world stonefields")
    expect(groups.get("new world remuera")).toBe("new world remuera")
  })

  it("matches whole words only and skips empty merchants", () => {
    const groups = storeGroups(["Farro", "Farrow Fresh", null, "  "])
    expect(groups.get("farrow fresh")).toBe("farrow fresh")
    expect(groups.has("")).toBe(false)
  })
})

describe("sorting, filtering and history", () => {
  const rows = [
    raspberries("New World", 699, "2026-01-02"),
    row({ name: "BANANAS", productName: "Bananas", total: 1500, issuedAt: day("2026-01-03") }),
    row({ name: "SALMON", productName: "Salmon", total: 900, currencyCode: "AUD" }),
    raspberries("PAK'nSAVE", 499, "2026-01-09"),
  ]
  const products = aggregateProducts(rows)

  it("sorts by spend in the default currency first", () => {
    expect(sortProductsBySpend(products, "NZD").map((product) => product.key)).toEqual([
      "bananas",
      "raspberries",
      "salmon",
    ])
  })

  it("filters by a case- and space-insensitive substring", () => {
    expect(filterProducts(products, "  RASP ").map((product) => product.key)).toEqual(["raspberries"])
    expect(filterProducts(products, "")).toHaveLength(3)
  })

  it("lists a product's purchases newest first with pack and price per unit", () => {
    const history = productHistory(rows, "raspberries")
    expect(history.map((entry) => entry.row.merchant)).toEqual(["PAK'nSAVE", "New World"])
    expect(history[0]).toMatchObject({ pack: "125 g", price: { cents: 3992, per: "kg" } })
  })
})

describe("product keys in URLs", () => {
  const keys = ["anchor milk 2%", "raspberries", ".", "..", "crème fraîche"]

  it("round-trips every key through a URL-safe segment", () => {
    for (const key of keys) {
      const segment = encodeProductSegment(key)
      expect(segment).toMatch(/^[A-Za-z0-9_-]+$/)
      expect(decodeProductSegment(segment)).toBe(key)
      expect(resolveProductKey(segment, keys)).toBe(key)
    }
  })

  it("never yields a dot segment, even for a key that is one", () => {
    expect(encodeProductSegment(".")).not.toMatch(/^\.+$/)
    expect(encodeProductSegment("..")).not.toMatch(/^\.+$/)
    expect(productPath("anchor milk 2%/x")).toBe(`/items/${encodeProductSegment("anchor milk 2%/x")}`)
  })

  it("decodes once: the raw key, a percent-encoded key and a non-canonical spelling do not resolve", () => {
    expect(resolveProductKey("raspberries", keys)).toBeNull()
    expect(resolveProductKey(encodeURIComponent("anchor milk 2%"), keys)).toBeNull()
    expect(resolveProductKey(encodeURIComponent(encodeProductSegment("raspberries")), ["raspberries"])).toBe(
      "raspberries"
    )
    // "YQ" is the canonical "a"; "YR" decodes to the same byte with stray low bits
    expect(decodeProductSegment("YQ")).toBe("a")
    expect(decodeProductSegment("YR")).toBeNull()
    expect(decodeProductSegment("YQ==")).toBeNull()
    expect(decodeProductSegment("")).toBeNull()
    expect(decodeProductSegment("_w")).toBeNull()
  })

  it("encodes NFC, so a decomposed spelling of a key gets the same URL", () => {
    const decomposed = "cre\u0300me frai\u0302che"
    expect(encodeProductSegment(decomposed)).toBe(encodeProductSegment("crème fraîche"))
    expect(itemProductKey({ name: "", productName: decomposed })).toBe("crème fraîche")
  })

  it("does not resolve an unknown product", () => {
    expect(resolveProductKey(encodeProductSegment("unknown"), keys)).toBeNull()
  })
})

describe("planRename", () => {
  const rows = [
    row({ id: "a1", name: "GARLIC", productName: "Garlic", issuedAt: day("2026-01-01") }),
    row({ id: "a2", name: "GARLIC NZ", productName: "garlic", issuedAt: day("2026-01-02") }),
    row({ id: "b1", name: "GARLIC LOOSE", productName: "NZ Garlic Loose", issuedAt: day("2026-01-05") }),
    row({ id: "c1", name: "ONIONS", productName: "Onions" }),
  ]

  it("matches the product case- and space-insensitively", () => {
    const plan = planRename(rows, "garlic", "  Garlic   Bulbs ")
    expect(plan).toEqual({
      ok: true,
      ids: ["a1", "a2"],
      productName: "Garlic Bulbs",
      productKey: "garlic bulbs",
      merged: false,
    })
  })

  it("merges into an existing product and takes its spelling", () => {
    const plan = planRename(rows, "nz garlic loose", "GARLIC")
    expect(plan).toEqual({ ok: true, ids: ["b1"], productName: "garlic", productKey: "garlic", merged: true })
  })

  it("only changes the spelling when the new name has the same key", () => {
    const plan = planRename(rows, "garlic", "GARLIC")
    expect(plan).toMatchObject({ ok: true, ids: ["a1", "a2"], productName: "GARLIC", merged: false })
  })

  it("matches rows whose product name is derived from the item name", () => {
    const derived = [row({ id: "d1", name: "RASPBERRIES 125G", productName: null })]
    expect(itemProductKey(derived[0])).toBe("raspberries")
    expect(planRename(derived, "raspberries", "Berries")).toMatchObject({ ok: true, ids: ["d1"] })
  })

  it("refuses an empty, too long or unknown name", () => {
    expect(planRename(rows, "garlic", "   ")).toEqual({ ok: false, error: "Enter a product name" })
    expect(planRename(rows, "garlic", "x".repeat(129))).toMatchObject({ ok: false })
    expect(planRename(rows, "leeks", "Leek")).toEqual({ ok: false, error: "Product not found" })
  })

  it("with requireExisting merges into an existing product", () => {
    const plan = planRename(rows, "nz garlic loose", "garlic", { requireExisting: true })
    expect(plan).toEqual({ ok: true, ids: ["b1"], productName: "garlic", productKey: "garlic", merged: true })
  })

  it("with requireExisting refuses a target that no longer exists instead of renaming", () => {
    expect(planRename(rows, "nz garlic loose", "garlic bulbs", { requireExisting: true })).toEqual({
      ok: false,
      error: "Product no longer exists",
    })
    expect(planRename(rows, "garlic", "GARLIC", { requireExisting: true })).toEqual({
      ok: false,
      error: "Product no longer exists",
    })
  })

  it("with requireExisting still reports a source that is gone", () => {
    expect(planRename(rows, "leeks", "garlic", { requireExisting: true })).toEqual({
      ok: false,
      error: "Product not found",
    })
  })
})

describe("formatting", () => {
  it("formats money and price per unit, also without a currency", () => {
    expect(formatMoney(5000, "NZD")).toBe("$50.00")
    expect(formatMoney(5000, "")).toBe("50.00")
    expect(formatMoney(null, "NZD")).toBe("")
    expect(formatUnitPrice(5000, "kg", "NZD")).toBe("$50.00/kg")
    expect(formatUnitPrice(5000, null, "NZD")).toBe("")
  })
})

describe("recentProductNames", () => {
  it("lists purchase lines newest first, undated last, discounts left out", () => {
    const rows = [
      row({ productName: "Old", issuedAt: day("2026-01-01") }),
      row({ productName: "Undated", issuedAt: null }),
      row({ productName: "New", issuedAt: day("2026-03-01") }),
      row({ productName: "Saving", total: -50, issuedAt: day("2026-04-01") }),
      row({ productName: "Middle", issuedAt: day("2026-02-01") }),
    ]
    expect(recentProductNames(rows)).toEqual(["New", "Middle", "Old", "Undated"])
  })

  it("falls back to the normalised line name and keeps repeats for the sentence to dedupe", () => {
    const rows = [
      row({ name: "RASPBERRIES 125G", productName: null, issuedAt: day("2026-01-01") }),
      row({ productName: "Raspberries", issuedAt: day("2026-02-01") }),
    ]
    expect(recentProductNames(rows)).toEqual(["Raspberries", "Raspberries"])
  })
})
