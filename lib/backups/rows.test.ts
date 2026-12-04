import { describe, expect, it, vi } from "vitest"
import {
  ARCHIVED_FIELD_TYPES,
  connectByCode,
  modelRestoreCounters,
  parseArchivedRecords,
  preprocessRowData,
} from "@/lib/backups/rows"
import { itemsFromBackupRows } from "@/lib/items/backup-rows"

// the archive path: JSON on export, then JSON.parse on restore
function archived(row: Record<string, unknown>): Record<string, unknown> {
  return JSON.parse(JSON.stringify(row))
}

const TRANSACTION = {
  id: "3f2a8c1e-9b4d-4e7a-8c21-5d6f7a8b9c0d",
  name: "2025",
  description: "1e5",
  merchant: "null",
  total: 1999,
  currencyCode: "EUR",
  convertedTotal: null,
  type: "expense",
  note: "00123",
  files: ["a"],
  extra: { vat: "19" },
  categoryCode: "food",
  projectCode: null,
  issuedAt: new Date("2025-04-10T01:02:03.000Z"),
  text: "[draft] 2025-01-01T00:00:00Z",
}

describe("preprocessRowData", () => {
  it("keeps number-like and null-like text exactly as archived", () => {
    const row = preprocessRowData(archived(TRANSACTION), ARCHIVED_FIELD_TYPES.transactions)
    expect(row).toMatchObject({ name: "2025", description: "1e5", merchant: "null", note: "00123" })
    expect(row.text).toBe("[draft] 2025-01-01T00:00:00Z")
    expect(row.id).toBe(TRANSACTION.id)
  })

  it("keeps text that looks like JSON or a date as text", () => {
    const row = preprocessRowData(archived({ note: "[1]", name: "{}", merchant: "2025-01-01T00:00:00.000Z" }), {})
    expect(row).toEqual({ note: "[1]", name: "{}", merchant: "2025-01-01T00:00:00.000Z" })
  })

  it("restores numeric columns, also from a number archived as a string", () => {
    const types = ARCHIVED_FIELD_TYPES.transactions
    expect(preprocessRowData(archived(TRANSACTION), types)).toMatchObject({ total: 1999, convertedTotal: null })
    expect(preprocessRowData({ total: "00123", convertedTotal: " 12.6 " }, types)).toEqual({
      total: 123,
      convertedTotal: 13,
    })
    expect(preprocessRowData({ total: "", convertedTotal: "abc" }, types)).toEqual({
      total: null,
      convertedTotal: null,
    })
  })

  it("turns ISO dates into Dates and leaves a missing one to the column default", () => {
    const row = preprocessRowData(archived(TRANSACTION), ARCHIVED_FIELD_TYPES.transactions)
    expect(row.issuedAt).toEqual(new Date("2025-04-10T01:02:03.000Z"))
    const category = preprocessRowData({ createdAt: "2024-12-31T23:59:59Z" }, ARCHIVED_FIELD_TYPES.categories)
    expect(category.createdAt).toEqual(new Date("2024-12-31T23:59:59Z"))
    expect(preprocessRowData({ createdAt: null }, ARCHIVED_FIELD_TYPES.projects).createdAt).toBeUndefined()
    expect(preprocessRowData({ createdAt: "not a date" }, ARCHIVED_FIELD_TYPES.projects).createdAt).toBeUndefined()
  })

  it("keeps JSON columns and parses one archived as a JSON string", () => {
    const types = ARCHIVED_FIELD_TYPES.transactions
    expect(preprocessRowData(archived(TRANSACTION), types)).toMatchObject({ files: ["a"], extra: { vat: "19" } })
    expect(preprocessRowData({ files: '["a"]', extra: '{"vat":"19"}' }, types)).toEqual({
      files: ["a"],
      extra: { vat: "19" },
    })
    expect(preprocessRowData({ options: "[broken" }, ARCHIVED_FIELD_TYPES.fields)).toEqual({ options: "[broken" })
  })

  it("parses a transaction's items archived as a JSON-encoded string", () => {
    const items = [{ name: "BREAD", quantity: 1, total: 250 }]
    const row = preprocessRowData({ items: JSON.stringify(items) }, ARCHIVED_FIELD_TYPES.transactions)
    expect(row.items).toEqual(items)
    expect(itemsFromBackupRows(row.items)).toEqual([
      expect.objectContaining({ name: "BREAD", quantity: 1, total: 250 }),
    ])
    expect(preprocessRowData(archived({ items }), ARCHIVED_FIELD_TYPES.transactions).items).toEqual(items)
    expect(preprocessRowData({ items: "" }, ARCHIVED_FIELD_TYPES.transactions).items).toBeUndefined()
  })

  it("leaves an empty JSON column unset so it takes its default or NULL instead of JSON null", () => {
    for (const blank of [null, "", "null", undefined]) {
      const transaction = preprocessRowData({ files: blank, extra: blank }, ARCHIVED_FIELD_TYPES.transactions)
      expect(transaction.files).toBeUndefined()
      expect(transaction.extra).toBeUndefined()
      expect(preprocessRowData({ options: blank }, ARCHIVED_FIELD_TYPES.fields).options).toBeUndefined()
      const file = preprocessRowData({ metadata: blank, analysis: blank }, ARCHIVED_FIELD_TYPES.files)
      expect(file.metadata).toBeUndefined()
      expect(file.analysis).toBeUndefined()
    }
    expect(preprocessRowData({ total: null }, ARCHIVED_FIELD_TYPES.transactions).total).toBeNull()
  })

  it("types an ai_usage row's date and counts and keeps its text and boolean columns", () => {
    const row = preprocessRowData(
      archived({
        createdAt: new Date("2026-12-01T00:00:00.000Z"),
        kind: "analyze",
        model: "2025",
        ok: false,
        inputTokens: "5900",
        outputTokens: 800,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        costMicroUsd: null,
      }),
      ARCHIVED_FIELD_TYPES.ai_usage
    )
    expect(row).toEqual({
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      kind: "analyze",
      model: "2025",
      ok: false,
      inputTokens: 5900,
      outputTokens: 800,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      costMicroUsd: null,
    })
  })

  it("keeps booleans and nested items untouched", () => {
    const items = [{ name: "0042", quantity: 2 }]
    expect(preprocessRowData({ isReviewed: false, items }, ARCHIVED_FIELD_TYPES.files)).toEqual({
      isReviewed: false,
      items,
    })
  })

  it("ignores Object.prototype keys of the type map", () => {
    expect(preprocessRowData({ constructor: "00123" }, {})).toEqual({ constructor: "00123" })
  })
})

describe("connectByCode", () => {
  it("connects a category or project by its code", () => {
    expect(connectByCode("u1", "food")).toEqual({ connect: { userId_code: { userId: "u1", code: "food" } } })
  })

  it("leaves a transaction without a category or project unconnected", () => {
    expect(connectByCode("u1", null)).toBeUndefined()
    expect(connectByCode("u1", undefined)).toBeUndefined()
    expect(connectByCode("u1", "")).toBeUndefined()
  })
})

describe("parseArchivedRecords", () => {
  it("reads an exported empty table as no records", () => {
    expect(parseArchivedRecords("projects.json", "[]")).toEqual([])
    expect(parseArchivedRecords("projects.json", '[{"code":"p"}]')).toEqual([{ code: "p" }])
  })

  it("treats a blank, broken or non-list entry as unreadable", () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    expect(parseArchivedRecords("projects.json", "")).toBeNull()
    expect(parseArchivedRecords("projects.json", " \n")).toBeNull()
    expect(parseArchivedRecords("projects.json", "[broken")).toBeNull()
    expect(parseArchivedRecords("projects.json", '{"code":"p"}')).toBeNull()
    vi.restoreAllMocks()
  })
})

describe("modelRestoreCounters", () => {
  it("reports the restored count alone when every record was restored", () => {
    expect(modelRestoreCounters("transactions.json", { inserted: 42, failed: 0, unreadable: false })).toEqual({
      "transactions.json": 42,
    })
  })

  it("reports records that were not restored", () => {
    expect(modelRestoreCounters("transactions.json", { inserted: 40, failed: 2, unreadable: false })).toEqual({
      "transactions.json": 40,
      "transactions.json records not restored (see the server log)": 2,
    })
  })

  it("reports a file that could not be read", () => {
    expect(modelRestoreCounters("settings.json", { inserted: 0, failed: 0, unreadable: true })).toEqual({
      "settings.json": 0,
      "settings.json could not be read, nothing restored from it": 0,
    })
  })
})
