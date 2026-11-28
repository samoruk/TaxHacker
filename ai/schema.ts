import { Field } from "@prisma/client"

export const UNCERTAIN_FIELDS_KEY = "_uncertain_fields"

// generated summaries and hidden text are never reviewed field by field, so they are never flagged
const NEVER_UNCERTAIN = new Set(["items", "name", "description", "text"])

export function uncertainFieldCodes(fields: Field[]): string[] {
  return fields
    .filter((field) => field.llm_prompt && field.isVisibleInAnalysis && !NEVER_UNCERTAIN.has(field.code))
    .map((field) => field.code)
}

function transactionItemsSchema(description: string) {
  return {
    type: "array",
    description,
    items: {
      type: "object",
      properties: {
        name: { type: "string" },
        subCategory: { type: "string" },
        quantity: { type: "number" },
        unit: { type: "string" },
        total: { type: "number" },
      },
      required: ["name", "subCategory", "quantity", "unit", "total"],
      additionalProperties: false,
    },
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
