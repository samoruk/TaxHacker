import { PACK_UNITS } from "@/lib/items/parse"
import { SUB_CATEGORIES } from "@/lib/items/sub-categories"
import { Field } from "@prisma/client"

export const UNCERTAIN_FIELDS_KEY = "_uncertain_fields"

// generated summaries and hidden text are never reviewed field by field, so they are never flagged
const NEVER_UNCERTAIN = new Set(["items", "name", "description", "text"])

export function uncertainFieldCodes(fields: Field[]): string[] {
  return fields
    .filter((field) => field.llm_prompt && field.isVisibleInAnalysis && !NEVER_UNCERTAIN.has(field.code))
    .map((field) => field.code)
}

// nullable members are anyOf with a separate null branch, the shape both OpenAI strict mode and Anthropic accept
export function transactionItemsSchema(description: string) {
  return {
    type: "array",
    description,
    items: {
      type: "object",
      properties: {
        name: { type: "string" },
        subCategory: {
          type: "string",
          enum: [...SUB_CATEGORIES],
          description:
            "shopping category of the line; a discount or promo saving is its own line with subCategory discount, " +
            "a bag, delivery or card fee is its own line with subCategory fees",
        },
        quantity: { type: "number" },
        unit: { type: "string" },
        total: { type: "number" },
        productName: {
          anyOf: [{ type: "string" }, { type: "null" }],
          description:
            "standard product name in title case, without brand codes, pack size, promo or markdown markers; " +
            "null when unreadable",
        },
        packSize: {
          anyOf: [{ type: "number" }, { type: "null" }],
          description:
            "size of one sale unit in packUnit: 125 for 125G, 1980 for 6X330ML, 12 for a dozen eggs, " +
            "1000 for items sold per kg; null when unknown",
        },
        packUnit: {
          anyOf: [{ type: "string", enum: [...PACK_UNITS] }, { type: "null" }],
          description: "unit of packSize: g for weight, ml for volume, each for counted items; null when unknown",
        },
      },
      required: ["name", "subCategory", "quantity", "unit", "total", "productName", "packSize", "packUnit"],
      additionalProperties: false,
    },
  }
}

// re-extract asks for the items alone, so the header fields cannot drift from what the user saved
export function itemsOnlySchema(itemsPrompt: string) {
  return {
    type: "object",
    properties: { items: transactionItemsSchema(itemsPrompt) },
    required: ["items"],
    additionalProperties: false,
  }
}

function uncertainFieldsSchema(codes: string[]) {
  return {
    type: "array",
    description: "header fields the document leaves ambiguous or unreadable, with a short reason; empty when confident",
    items: {
      type: "object",
      properties: {
        field: { type: "string", enum: codes },
        reason: { type: "string" },
      },
      required: ["field", "reason"],
      additionalProperties: false,
    },
  }
}

export const fieldsToJsonSchema = (fields: Field[]) => {
  const fieldsWithPrompt = fields.filter((field) => field.llm_prompt)
  const properties: Record<string, unknown> = {}
  for (const field of fieldsWithPrompt) {
    properties[field.code] =
      field.code === "items"
        ? transactionItemsSchema(field.llm_prompt || "")
        : { type: field.type, description: field.llm_prompt || "" }
  }

  // an empty enum is invalid for both providers, so the property is left out when nothing can be flagged
  const codes = uncertainFieldCodes(fields)
  if (codes.length > 0) {
    properties[UNCERTAIN_FIELDS_KEY] = uncertainFieldsSchema(codes)
  }

  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  }
}
