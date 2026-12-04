import { ActionState } from "@/lib/actions"
import { parseProductGroups, ProductGroup } from "@/lib/items/ai-groups"
import { analyzeText } from "./analyze"
import type { LLMConfig } from "./llm-config"
import type { AiUsageBreakdown } from "./usage"

export type ProductGroupsResult = { groups: ProductGroup[]; tokensUsed: number; usage: AiUsageBreakdown; model: string }

export const productGroupsSchema = {
  type: "object",
  properties: {
    groups: {
      type: "array",
      description: "groups of two or more names that are the same product; empty when none",
      items: {
        type: "object",
        properties: {
          canonical: { type: "string", description: "the clearest member name, copied exactly" },
          members: {
            type: "array",
            description: "every name of the group, copied exactly as listed, including the canonical one",
            items: { type: "string" },
          },
        },
        required: ["canonical", "members"],
        additionalProperties: false,
      },
    },
  },
  required: ["groups"],
  additionalProperties: false,
}

export function buildGroupingPrompt(names: string[]): string {
  return [
    "Below are product names from one household's grocery receipts, one per line.",
    "Group the names that are the same product written differently: abbreviations, word order, typos, " +
      "a brand written out or left off, a pack size left in the name.",
    "Different flavours, varieties, fat contents, organic and non-organic, or different brands are different " +
      "products and never share a group.",
    "Copy every name exactly as listed. A name belongs to at most one group. Leave out names with no match; " +
      "return an empty list when nothing matches.",
    "",
    ...names,
  ].join("\n")
}

export async function groupProducts(names: string[], llmConfig: LLMConfig): Promise<ActionState<ProductGroupsResult>> {
  const result = await analyzeText(buildGroupingPrompt(names), productGroupsSchema, llmConfig)
  if (!result.data) return { success: false, error: result.error ?? "AI grouping failed" }
  const { tokensUsed, usage, model } = result.data
  if (!result.success) {
    return {
      success: false,
      error: result.error ?? "AI grouping failed",
      data: { groups: [], tokensUsed, usage, model },
    }
  }
  return { success: true, data: { groups: parseProductGroups(result.data.output), tokensUsed, usage, model } }
}
