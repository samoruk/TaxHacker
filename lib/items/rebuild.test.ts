import { describe, expect, it } from "vitest"
import {
  itemDataLockKey,
  itemFillWrites,
  planFileHashes,
  planItemRebuild,
  planLegacyRename,
  planSubCategoryRemap,
  RebuildFile,
  RebuildItem,
  RebuildTransaction,
  rebuildCounters,
} from "@/lib/items/rebuild"

function item(overrides: Partial<RebuildItem> & { id: string; transactionId: string; name: string }): RebuildItem {
  return {
    quantity: 1,
    unit: null,
    unitPrice: null,
    total: null,
    productName: null,
    packSize: null,
    packUnit: null,
    ...overrides,
  }
}

function file(id: string, createdAt: string, contentHash: string | null = null): RebuildFile {
  return { id, createdAt: new Date(createdAt), contentHash }
}

const CLEAN_ITEM = item({
  id: "i1",
  transactionId: "t1",
  name: "RASPBERRIES 125G",
  productName: "Raspberries",
  packSize: 125,
  packUnit: "g",
})

describe("planItemRebuild", () => {
  it("does nothing on clean data", () => {
    const plan = planItemRebuild(
      [{ id: "t1", extra: { items: [{ name: "RASPBERRIES 125G", total: 399 }] } }],
      [CLEAN_ITEM],
      [file("f1", "2025-01-01", "aaa")]
    )
    expect(plan).toEqual({ create: [], fill: [], filesToHash: [] })
  })

  it("creates rows from extra.items only for transactions with no item rows, money kept in cents", () => {
    const transactions: RebuildTransaction[] = [
      { id: "t1", extra: { items: [{ name: "RASPBERRIES 125G", total: 399 }] } },
      {
        id: "t2",
        extra: {
          items: [
            { name: "GARLIC", unit: "kg", quantity: "0.095", total: 475 },
            { name: "FORTUNE FAVOURS MYSTIC HAZY 6X330ML", quantity: 1, total: "2499", unitPrice: 2499 },
            { name: "   " },
            { total: 100 },
          ],
        },
      },
      { id: "t3", extra: null },
      { id: "t4", extra: { items: "not a list" } },
    ]
    const plan = planItemRebuild(transactions, [CLEAN_ITEM], [])

    expect(plan.create).toHaveLength(1)
    expect(plan.create[0].transactionId).toBe("t2")
    expect(plan.create[0].items).toEqual([
      expect.objectContaining({
        name: "GARLIC",
        quantity: 0.095,
        total: 475,
        unitPrice: 5000,
        productName: "Garlic",
        packSize: 1000,
        packUnit: "g",
      }),
      expect.objectContaining({
        name: "FORTUNE FAVOURS MYSTIC HAZY 6X330ML",
        total: 2499,
        unitPrice: 2499,
        productName: "Fortune Favours Mystic Hazy",
        packSize: 1980,
        packUnit: "ml",
      }),
    ])
  })

  it("gives a legacy item without a quantity the column default of 1 and its unit price", () => {
    const plan = planItemRebuild([{ id: "t1", extra: { items: [{ name: "BREAD", total: 450 }] } }], [], [])
    expect(plan.create[0].items[0]).toMatchObject({ quantity: 1, total: 450, unitPrice: 450 })
  })

  it("keeps model values from extra.items", () => {
    const plan = planItemRebuild(
      [
        {
          id: "t1",
          extra: {
            items: [{ name: "RASPBERRIES 125G", productName: "Fresh Raspberries", packSize: 250, packUnit: "g" }],
          },
        },
      ],
      [],
      []
    )
    expect(plan.create[0].items[0]).toMatchObject({ productName: "Fresh Raspberries", packSize: 250, packUnit: "g" })
  })

  it("fills only null product names and packs on existing rows", () => {
    const items = [
      item({ id: "a", transactionId: "t1", name: "RASPBERRIES 125G" }),
      item({ id: "b", transactionId: "t1", name: "MILK 2L", productName: "Lite Milk" }),
      item({ id: "c", transactionId: "t1", name: "EGGS 12PK", packSize: 10, packUnit: "each" }),
      item({ id: "d", transactionId: "t1", name: "BAKERY ITEM", productName: "Bread" }),
      item({ id: "e", transactionId: "t1", name: "COFFEE 200G", packSize: 250, packUnit: null }),
    ]
    const plan = planItemRebuild([{ id: "t1", extra: {} }], items, [])
    expect(plan.create).toEqual([])
    expect(plan.fill).toEqual([
      { id: "a", productName: "Raspberries", packSize: 125, packUnit: "g" },
      { id: "b", packSize: 2000, packUnit: "ml" },
      { id: "c", productName: "Eggs" },
      { id: "e", productName: "Coffee" },
    ])
  })

  it("fills a null unit price from total and quantity, and leaves a set or unknowable one alone", () => {
    const items = [
      item({ id: "a", transactionId: "t1", name: "Bread", productName: "Bread", quantity: 2, total: 700 }),
      item({
        id: "b",
        transactionId: "t1",
        name: "Milk",
        productName: "Milk",
        quantity: 1,
        total: 450,
        unitPrice: 400,
      }),
      item({ id: "c", transactionId: "t1", name: "Eggs", productName: "Eggs", quantity: 0, total: 900 }),
      item({ id: "d", transactionId: "t1", name: "Jam", productName: "Jam", quantity: 1, total: null }),
    ]
    expect(planItemRebuild([{ id: "t1", extra: {} }], items, []).fill).toEqual([{ id: "a", unitPrice: 350 }])
  })

  it("lists files without a content hash", () => {
    const plan = planItemRebuild([], [], [file("f1", "2025-01-01", "aaa"), file("f2", "2025-01-02")])
    expect(plan.filesToHash).toEqual(["f2"])
  })

  it("is a no-op on a second run over the result of the first", () => {
    const transactions: RebuildTransaction[] = [
      {
        id: "t1",
        extra: {
          items: [
            { name: "RASPBERRIES 125G", total: 399 },
            { name: "BAKERY ITEM", total: 500 },
          ],
        },
      },
    ]
    const first = planItemRebuild(transactions, [], [])
    const written = first.create.flatMap(({ transactionId, items }) =>
      items.map((created, index) =>
        item({
          id: `${transactionId}-${index}`,
          transactionId,
          name: created.name,
          total: created.total ?? null,
          unitPrice: created.unitPrice,
          productName: created.productName,
          packSize: created.packSize,
          packUnit: created.packUnit,
        })
      )
    )
    expect(written).toHaveLength(2)
    expect(planItemRebuild(transactions, written, [])).toEqual({ create: [], fill: [], filesToHash: [] })
  })
})

describe("planLegacyRename", () => {
  const legacy = (id: string, items: unknown[], other: Record<string, unknown> = {}): RebuildTransaction => ({
    id,
    extra: { ...other, items },
  })

  it("names matching extra.items entries of item-less transactions, keeping everything else", () => {
    const transactions = [
      legacy(
        "t1",
        [
          { name: "GARLIC NZ LOOSE", total: 475 },
          { name: "ONIONS", total: 300 },
        ],
        { note: "kept" }
      ),
      legacy("t2", [{ name: "garlic nz loose", productName: "Garlic NZ Loose", unit: "kg" }]),
    ]
    expect(planLegacyRename(transactions, [], "garlic nz loose", "Garlic")).toEqual([
      {
        id: "t1",
        extra: {
          note: "kept",
          items: [
            { name: "GARLIC NZ LOOSE", total: 475, productName: "Garlic" },
            { name: "ONIONS", total: 300 },
          ],
        },
      },
      { id: "t2", extra: { items: [{ name: "garlic nz loose", productName: "Garlic", unit: "kg" }] } },
    ])
  })

  it("matches the key the rebuild would give the row, from a stored product name before the item name", () => {
    const transactions = [legacy("t1", [{ name: "GRLC 1KG", productName: "Garlic NZ Loose" }, { name: "GARLIC" }])]
    expect(planLegacyRename(transactions, [], "garlic nz loose", "Garlic")[0].extra.items).toEqual([
      { name: "GRLC 1KG", productName: "Garlic" },
      { name: "GARLIC" },
    ])
  })

  it("leaves transactions with item rows to the row rename, and skips ones with nothing to rename", () => {
    const transactions = [
      legacy("t1", [{ name: "GARLIC NZ LOOSE" }]),
      legacy("t2", [{ name: "ONIONS" }]),
      { id: "t3", extra: null },
      { id: "t4", extra: { items: "not a list" } },
      legacy("t5", [null, { name: "  " }, { name: 3 }]),
    ]
    expect(planLegacyRename(transactions, [{ transactionId: "t1" }], "garlic nz loose", "Garlic")).toEqual([])
  })

  it("makes the rebuild create renamed rows", () => {
    const [renamed] = planLegacyRename([legacy("t1", [{ name: "GARLIC NZ LOOSE" }])], [], "garlic nz loose", "Garlic")
    const plan = planItemRebuild([{ id: renamed.id, extra: renamed.extra }], [], [])
    expect(plan.create[0].items[0].productName).toBe("Garlic")
  })
})

describe("itemDataLockKey", () => {
  it("gives each user a stable key of their own", () => {
    expect(itemDataLockKey("u1")).toBe(itemDataLockKey("u1"))
    expect(itemDataLockKey("u1")).not.toBe(itemDataLockKey("u2"))
  })
})

describe("planFileHashes", () => {
  it("gives identical bytes' hash only to the oldest file and reports the rest", () => {
    const files = [
      file("new", "2025-03-01"),
      file("old", "2025-01-01"),
      file("mid", "2025-02-01"),
      file("x", "2025-01-05"),
    ]
    const computed = new Map([
      ["new", "h1"],
      ["old", "h1"],
      ["mid", "h1"],
      ["x", "h2"],
    ])
    expect(planFileHashes(files, computed)).toEqual({
      release: [],
      assign: [
        { id: "old", contentHash: "h1" },
        { id: "x", contentHash: "h2" },
      ],
      duplicates: [
        { id: "mid", sameAs: "old", heldBefore: false },
        { id: "new", sameAs: "old", heldBefore: false },
      ],
    })
  })

  it("keeps a hash already held by another file", () => {
    const files = [file("older", "2025-01-01"), file("holder", "2025-02-01", "h1")]
    expect(planFileHashes(files, new Map([["older", "h1"]]))).toEqual({
      release: [],
      assign: [],
      duplicates: [{ id: "older", sameAs: "holder", heldBefore: true }],
    })
  })

  it("skips files already hashed or not readable, and is idempotent", () => {
    const files = [file("a", "2025-01-01", "h1"), file("b", "2025-01-02"), file("c", "2025-01-03")]
    const computed = new Map([["c", "h3"]])
    const first = planFileHashes(files, computed)
    expect(first).toEqual({ release: [], assign: [{ id: "c", contentHash: "h3" }], duplicates: [] })

    const after = files.map((f) => (f.id === "c" ? { ...f, contentHash: "h3" } : f))
    expect(planFileHashes(after, computed)).toEqual({ release: [], assign: [], duplicates: [] })
  })

  it("gives the hash to a live file over an older orphan with the same bytes", () => {
    const files = [file("orphan", "2025-01-01"), file("live", "2025-02-01")]
    const computed = new Map([
      ["orphan", "h1"],
      ["live", "h1"],
    ])
    expect(planFileHashes(files, computed, new Set(["orphan"]))).toEqual({
      release: [],
      assign: [{ id: "live", contentHash: "h1" }],
      duplicates: [{ id: "orphan", sameAs: "live", heldBefore: false }],
    })
  })

  it("moves a hash an orphan already holds to an unhashed live file, keeping the orphan row", () => {
    const files = [file("orphan", "2025-01-01", "h1"), file("live", "2025-02-01")]
    expect(planFileHashes(files, new Map([["live", "h1"]]), new Set(["orphan"]))).toEqual({
      release: [{ id: "orphan", contentHash: "h1" }],
      assign: [{ id: "live", contentHash: "h1" }],
      duplicates: [{ id: "orphan", sameAs: "live", heldBefore: false }],
    })
  })

  it("hashes a lone orphan, and leaves a second orphan copy unhashed", () => {
    const files = [file("o1", "2025-01-01"), file("o2", "2025-02-01")]
    const computed = new Map([
      ["o1", "h1"],
      ["o2", "h1"],
    ])
    expect(planFileHashes(files, computed, new Set(["o1", "o2"]))).toEqual({
      release: [],
      assign: [{ id: "o1", contentHash: "h1" }],
      duplicates: [{ id: "o2", sameAs: "o1", heldBefore: false }],
    })
  })

  it("never takes a hash away from a live holder for an orphan", () => {
    const files = [file("orphan", "2025-01-01"), file("live", "2025-02-01", "h1")]
    expect(planFileHashes(files, new Map([["orphan", "h1"]]), new Set(["orphan"]))).toEqual({
      release: [],
      assign: [],
      duplicates: [{ id: "orphan", sameAs: "live", heldBefore: true }],
    })
  })
})

describe("itemFillWrites", () => {
  it("guards the name and the pack pair separately", () => {
    expect(itemFillWrites({ id: "i1", productName: "Raspberries", packSize: 125, packUnit: "g" })).toEqual([
      { where: { id: "i1", productName: null }, data: { productName: "Raspberries" } },
      { where: { id: "i1", packSize: null, packUnit: null }, data: { packSize: 125, packUnit: "g" } },
    ])
  })

  it("writes only what the fill carries", () => {
    expect(itemFillWrites({ id: "i1", productName: "Bananas" })).toEqual([
      { where: { id: "i1", productName: null }, data: { productName: "Bananas" } },
    ])
    expect(itemFillWrites({ id: "i1", packSize: 12, packUnit: "each" })).toEqual([
      { where: { id: "i1", packSize: null, packUnit: null }, data: { packSize: 12, packUnit: "each" } },
    ])
    expect(itemFillWrites({ id: "i1", unitPrice: 350 })).toEqual([
      { where: { id: "i1", unitPrice: null }, data: { unitPrice: 350 } },
    ])
    expect(itemFillWrites({ id: "i1", packSize: 12 })).toEqual([])
  })
})

describe("planSubCategoryRemap", () => {
  it("lists only values that change, with their counts, most rows first", () => {
    expect(
      planSubCategoryRemap([
        { value: "pantry", count: 9 },
        { value: "vegetables", count: 3 },
        { value: "Dairy", count: 5 },
        { value: "beverages", count: 5 },
        { value: "mystery", count: 1 },
        { value: "fresh produce", count: 7 },
      ])
    ).toEqual([
      { from: "beverages", to: "drinks", count: 5 },
      { from: "Dairy", to: "dairy & eggs", count: 5 },
      { from: "vegetables", to: "fresh produce", count: 3 },
      { from: "mystery", to: "other", count: 1 },
    ])
  })

  it("leaves null out and clears blank values", () => {
    expect(
      planSubCategoryRemap([
        { value: null, count: 12 },
        { value: "  ", count: 2 },
      ])
    ).toEqual([{ from: "  ", to: null, count: 2 }])
  })

  it("adds up repeated values", () => {
    expect(
      planSubCategoryRemap([
        { value: "snacks", count: 2 },
        { value: "snacks", count: 3 },
      ])
    ).toEqual([{ from: "snacks", to: "snacks & sweets", count: 5 }])
  })

  it("plans nothing on a second run over the result of the first", () => {
    const first = planSubCategoryRemap([
      { value: "protein", count: 2 },
      { value: "Others", count: 1 },
      { value: "deli", count: 4 },
    ])
    const after = new Map<string | null, number>([["deli", 4]])
    for (const { to, count } of first) after.set(to, (after.get(to) ?? 0) + count)
    expect(planSubCategoryRemap([...after].map(([value, count]) => ({ value, count })))).toEqual([])
  })
})

describe("rebuildCounters", () => {
  it("labels every count", () => {
    const counters = rebuildCounters({
      transactionsWithNewItems: 2,
      itemsCreated: 5,
      itemsFilled: 3,
      subCategoryRemap: [
        { from: "vegetables", to: "fresh produce", count: 6 },
        { from: "dairy", to: "dairy & eggs", count: 2 },
      ],
      filesHashed: 4,
      unreadableFiles: 1,
      duplicateFiles: [{ id: "b", filename: "b.jpg", sameAs: "a", sameAsFilename: "a.jpg", heldBefore: false }],
    })
    expect(Object.values(counters)).toEqual([2, 5, 3, 8, 4, 1, 1])
    expect(counters).toHaveProperty(["Duplicate uploads of another file (left unhashed)"], 1)
    expect(counters).toHaveProperty(["Item rows moved to a listed sub-category"], 8)
  })
})
