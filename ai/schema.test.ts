import { describe, expect, it } from "vitest"
import { fieldsToJsonSchema, itemsOnlySchema, transactionItemsSchema } from "@/ai/schema"
import { SUB_CATEGORIES } from "@/lib/items/sub-categories"
import { Field } from "@prisma/client"

function field(code: string, llm_prompt: string, type = "string"): Field {
  return { code, llm_prompt, type, isVisibleInAnalysis: true } as Field
}

type ItemSchema = {
  type: string
  properties: Record<string, Record<string, unknown>>
  required: string[]
  additionalProperties: boolean
}

function itemSchema(): ItemSchema {
  const schema = fieldsToJsonSchema([field("total", "total", "number"), field("items", "line items", "array")])
  const items = schema.properties.items as { type: string; description: string; items: ItemSchema }
  expect(items.type).toBe("array")
  expect(items.description).toBe("line items")
  return items.items
}

describe("fieldsToJsonSchema items", () => {
  it("requires every item property, the three pack members included", () => {
    const schema = itemSchema()
    expect(schema.type).toBe("object")
    expect(schema.additionalProperties).toBe(false)
    expect([...schema.required].sort()).toEqual(Object.keys(schema.properties).sort())
    expect(schema.required).toEqual(
      expect.arrayContaining(["name", "quantity", "total", "productName", "packSize", "packUnit"])
    )
  })

  it("makes the pack members nullable with a separate null branch and no parent type", () => {
    const { productName, packSize, packUnit } = itemSchema().properties
    for (const member of [productName, packSize, packUnit]) {
      expect(member).not.toHaveProperty("type")
      expect(member.anyOf).toHaveLength(2)
      expect((member.anyOf as unknown[])[1]).toEqual({ type: "null" })
    }
    expect((productName.anyOf as unknown[])[0]).toEqual({ type: "string" })
    expect((packSize.anyOf as unknown[])[0]).toEqual({ type: "number" })
  })

  it("limits packUnit to g, ml and each", () => {
    const { packUnit } = itemSchema().properties
    expect((packUnit.anyOf as unknown[])[0]).toEqual({ type: "string", enum: ["g", "ml", "each"] })
  })

  it("limits subCategory to the fixed list and names the discount and fee lines", () => {
    const { subCategory } = itemSchema().properties
    expect(subCategory.type).toBe("string")
    expect(subCategory.enum).toEqual([...SUB_CATEGORIES])
    expect(subCategory.description).toContain("subCategory discount")
    expect(subCategory.description).toContain("subCategory fees")
  })

  it("leaves items out when the field has no prompt", () => {
    const schema = fieldsToJsonSchema([{ ...field("items", ""), llm_prompt: null } as Field])
    expect(schema.properties).not.toHaveProperty("items")
  })
})

describe("itemsOnlySchema", () => {
  it("wraps the item array as the only required property", () => {
    const schema = itemsOnlySchema("every line item")
    expect(schema.type).toBe("object")
    expect(schema.required).toEqual(["items"])
    expect(schema.additionalProperties).toBe(false)
    expect(Object.keys(schema.properties)).toEqual(["items"])
  })

  it("takes the description from the items prompt and keeps the full item shape", () => {
    const { items } = itemsOnlySchema("every line item").properties
    expect(items.description).toBe("every line item")
    expect(items).toEqual(transactionItemsSchema("every line item"))
    const full = fieldsToJsonSchema([field("items", "every line item", "array")]).properties.items
    expect(items).toEqual(full)
  })
})
