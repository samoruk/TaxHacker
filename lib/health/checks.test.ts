import { describe, expect, it } from "vitest"
import { ORPHAN_GRACE_MS } from "@/lib/files/hash-holder"
import {
  duplicatesCheck,
  HealthCheck,
  HealthFile,
  healthProblemCount,
  HealthTransaction,
  infoChecks,
  merchantVariantsCheck,
  mismatchCheck,
  missingUnitPriceCheck,
  oddDatesCheck,
  orphanFilesCheck,
  otherItemsCheck,
  problemChecks,
  smallGapCheck,
  UNSORTED_WAITING_DAYS,
  unsortedWaitingCheck,
} from "@/lib/health/checks"
import { ProductItemRow } from "@/lib/items/aggregate"
import { MERGE_AI_SUGGESTIONS_SETTING } from "@/lib/items/ai-groups"
import { MERGE_DISMISSED_SETTING } from "@/lib/items/similar"

const NOW = new Date("2026-12-05T00:00:00Z")
const DAY_MS = 24 * 60 * 60 * 1000

function transaction(overrides: Partial<HealthTransaction> & { id: string }): HealthTransaction {
  return {
    total: 1000,
    merchant: "New World",
    issuedAt: new Date("2026-11-30T00:00:00Z"),
    createdAt: new Date("2026-12-01T00:00:00Z"),
    files: [],
    ...overrides,
  }
}

function file(overrides: Partial<HealthFile> & { id: string }): HealthFile {
  return {
    filename: `${overrides.id}.jpg`,
    isReviewed: true,
    createdAt: new Date("2026-11-01T00:00:00Z"),
    ...overrides,
  }
}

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
    unitPrice: 100,
    total: 100,
    packSize: null,
    packUnit: null,
    subCategory: null,
    merchant: "New World",
    issuedAt: new Date("2026-11-01T00:00:00Z"),
    currencyCode: "NZD",
    type: "expense",
    ...overrides,
  }
}

const sum = (transactionId: string, count: number, total: number) => ({
  transactionId,
  count,
  sum: total,
  nullTotals: 0,
})

describe("mismatchCheck and smallGapCheck", () => {
  const transactions = [
    transaction({ id: "ok" }),
    transaction({ id: "short", total: 5000 }),
    transaction({ id: "small", total: 1050 }),
    transaction({ id: "none" }),
  ]
  const sums = [sum("ok", 2, 1000), sum("short", 2, 3000), sum("small", 1, 1000)]

  it("counts mismatches over a dollar as a problem linking to the filter", () => {
    expect(mismatchCheck(transactions, sums)).toMatchObject({
      count: 1,
      level: "problem",
      href: "/transactions?itemsCheck=mismatch",
    })
  })

  it("counts small gaps as info linking to the small filter", () => {
    expect(smallGapCheck(transactions, sums)).toMatchObject({
      count: 1,
      level: "info",
      href: "/transactions?itemsCheck=small",
    })
  })

  it("finds nothing when every receipt adds up", () => {
    expect(mismatchCheck([transaction({ id: "ok" })], [sum("ok", 1, 1000)]).count).toBe(0)
    expect(smallGapCheck([transaction({ id: "ok" })], [sum("ok", 1, 1000)]).count).toBe(0)
  })
})

describe("orphanFilesCheck", () => {
  it("lists reviewed files no transaction lists, newest first, with preview links", () => {
    const files = [
      file({ id: "listed" }),
      file({ id: "old-orphan", createdAt: new Date("2026-10-01T00:00:00Z") }),
      file({ id: "new-orphan", createdAt: new Date("2026-11-20T00:00:00Z") }),
      file({ id: "unsorted", isReviewed: false }),
    ]
    const check = orphanFilesCheck(files, [transaction({ id: "t1", files: ["listed"] })], NOW)
    expect(check).toMatchObject({ count: 2, level: "problem", href: null })
    expect(check.details?.map((detail) => detail.href)).toEqual([
      "/files/preview/new-orphan",
      "/files/preview/old-orphan",
    ])
    expect(check.details?.[0]).toMatchObject({ label: "new-orphan.jpg", note: "added 2026-11-20" })
  })

  it("respects the attach grace period of orphanFileIds", () => {
    const attaching = file({ id: "attaching", createdAt: new Date(NOW.getTime() - ORPHAN_GRACE_MS + 1000) })
    const settled = file({ id: "settled", createdAt: new Date(NOW.getTime() - ORPHAN_GRACE_MS) })
    const check = orphanFilesCheck([attaching, settled], [], NOW)
    expect(check.count).toBe(1)
    expect(check.details?.[0].label).toBe("settled.jpg")
  })

  it("finds nothing when every reviewed file is listed", () => {
    const check = orphanFilesCheck([file({ id: "a" })], [transaction({ id: "t1", files: ["a"] })], NOW)
    expect(check).toMatchObject({ count: 0, details: [] })
  })
})

describe("oddDatesCheck", () => {
  const added = new Date("2026-12-01T00:00:00Z")

  it("lists a future date and a date more than 3 years old, with transaction links", () => {
    const check = oddDatesCheck([
      transaction({ id: "fine", createdAt: added, issuedAt: new Date("2026-11-28T00:00:00Z") }),
      transaction({ id: "future", createdAt: added, issuedAt: new Date("2026-12-10T00:00:00Z") }),
      transaction({
        id: "old",
        createdAt: new Date("2026-11-30T00:00:00Z"),
        issuedAt: new Date("2023-11-01T00:00:00Z"),
        merchant: null,
      }),
      transaction({ id: "undated", createdAt: added, issuedAt: null }),
    ])
    expect(check).toMatchObject({ count: 2, level: "problem", href: null })
    expect(check.details).toEqual([
      { label: "New World · 2026-12-10", href: "/transactions/future", note: "after the day it was added" },
      {
        label: "No merchant · 2023-11-01",
        href: "/transactions/old",
        note: "more than 3 years before the day it was added",
      },
    ])
  })

  it("does not flag a day and month swap that stays within the plausible range", () => {
    // 2026-01-12 read for 2026-12-01: old but well within 3 years, so the swap is not a health problem
    const check = oddDatesCheck([
      transaction({ id: "swap", createdAt: added, issuedAt: new Date("2026-01-12T00:00:00Z") }),
    ])
    expect(check.count).toBe(0)
  })

  it("finds nothing without dated transactions", () => {
    expect(oddDatesCheck([]).count).toBe(0)
  })
})

describe("unsortedWaitingCheck", () => {
  it("counts unreviewed files older than the threshold, oldest first", () => {
    const threshold = new Date(NOW.getTime() - UNSORTED_WAITING_DAYS * DAY_MS)
    const files = [
      file({ id: "just-in", isReviewed: false, createdAt: new Date(threshold.getTime() + 1000) }),
      file({ id: "at-threshold", isReviewed: false, createdAt: threshold }),
      file({ id: "older", isReviewed: false, createdAt: new Date("2026-10-01T00:00:00Z") }),
      file({ id: "reviewed", isReviewed: true, createdAt: new Date("2026-10-01T00:00:00Z") }),
    ]
    const check = unsortedWaitingCheck(files, NOW)
    expect(check).toMatchObject({ count: 2, level: "problem", href: "/unsorted" })
    expect(check.details?.map((detail) => detail.label)).toEqual(["older.jpg", "at-threshold.jpg"])
  })

  it("finds nothing when Unsorted is empty or fresh", () => {
    expect(unsortedWaitingCheck([file({ id: "a", isReviewed: false, createdAt: NOW })], NOW).count).toBe(0)
  })
})

describe("merchantVariantsCheck", () => {
  it("groups spellings by store, most used spelling first, with search links", () => {
    const check = merchantVariantsCheck([
      "New World",
      "NEW WORLD",
      "New World",
      "New  World ",
      "New World Stonefields",
      "Countdown",
      "Pak'nSave",
      null,
      "",
    ])
    expect(check).toMatchObject({ count: 1, level: "info" })
    expect(check.details).toEqual([
      {
        label: "New World",
        note: "3 spellings",
        links: [
          { label: "New World (3)", href: "/transactions?search=New%20World" },
          { label: "NEW WORLD (1)", href: "/transactions?search=NEW%20WORLD" },
          { label: "New World Stonefields (1)", href: "/transactions?search=New%20World%20Stonefields" },
        ],
      },
    ])
  })

  it("finds nothing when every store has one spelling", () => {
    expect(merchantVariantsCheck(["New World", "New World", "Countdown"]).count).toBe(0)
  })
})

describe("duplicatesCheck", () => {
  const rows = [
    row({ name: "ANCHOR BLUE MILK", productName: "Anchor Blue Milk" }),
    row({ name: "BLUE MILK", productName: "Blue Milk" }),
    row({ name: "BANANAS", productName: "Bananas" }),
    row({ name: "CAVENDISH", productName: "Cavendish" }),
  ]

  it("counts rule suggestions and stored AI suggestions", () => {
    const ai = JSON.stringify({
      createdAt: "2026-12-01T00:00:00Z",
      tokensUsed: 10,
      pairs: [{ a: "bananas", b: "cavendish" }],
    })
    const check = duplicatesCheck(rows, { [MERGE_AI_SUGGESTIONS_SETTING]: ai })
    expect(check).toMatchObject({ count: 2, level: "info", href: "/items#possible-duplicates" })
    expect(check.description).toContain("1 by name, 1 from Ask AI")
  })

  it("leaves out dismissed pairs", () => {
    const dismissed = JSON.stringify([["anchor blue milk", "blue milk"]])
    expect(duplicatesCheck(rows, { [MERGE_DISMISSED_SETTING]: dismissed }).count).toBe(0)
  })
})

describe("otherItemsCheck and missingUnitPriceCheck", () => {
  it("counts items in the other sub-category", () => {
    const rows = [row({ subCategory: "other" }), row({ subCategory: "Other" }), row({ subCategory: "bakery" })]
    expect(otherItemsCheck(rows)).toMatchObject({ count: 2, level: "info" })
    expect(otherItemsCheck([row({ subCategory: null })]).count).toBe(0)
  })

  it("counts items with a total and quantity but no unit price, linking to the rebuild", () => {
    const rows = [
      row({ unitPrice: null, total: 500, quantity: 2 }),
      row({ unitPrice: null, total: null, quantity: 1 }),
      row({ unitPrice: null, total: 500, quantity: 0 }),
      row({ unitPrice: 250, total: 500, quantity: 2 }),
    ]
    expect(missingUnitPriceCheck(rows)).toMatchObject({ count: 1, level: "info", href: "/settings/backups" })
    expect(missingUnitPriceCheck([]).count).toBe(0)
  })
})

describe("problemChecks, infoChecks and healthProblemCount", () => {
  it("splits checks by level", () => {
    const problems = problemChecks({ transactions: [], sums: [], files: [] }, NOW)
    expect(problems.map((check) => check.id)).toEqual(["mismatch", "orphan-files", "odd-dates", "unsorted-waiting"])
    expect(problems.every((check) => check.level === "problem")).toBe(true)

    const info = infoChecks({ transactions: [], sums: [], rows: [], settings: {} })
    expect(info.map((check) => check.id)).toEqual([
      "small-gap",
      "merchant-variants",
      "duplicates",
      "other-items",
      "missing-unit-price",
    ])
    expect(info.every((check) => check.level === "info")).toBe(true)
  })

  it("sums problem counts and ignores info counts", () => {
    const check = (level: HealthCheck["level"], count: number): HealthCheck => ({
      id: "mismatch",
      title: "",
      description: "",
      count,
      level,
      href: null,
    })
    expect(healthProblemCount([check("problem", 14), check("problem", 3), check("info", 266)])).toBe(17)
    expect(healthProblemCount([])).toBe(0)
  })
})
