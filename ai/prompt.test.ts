import { describe, expect, it } from "vitest"
import { buildItemsOnlyPrompt, buildLLMPrompt, dateOrderSentence, ITEMS_RECONCILE_SENTENCE } from "@/ai/prompt"
import { Field } from "@prisma/client"

function field(code: string, llm_prompt: string | null, isVisibleInAnalysis = true): Field {
  return { code, llm_prompt, isVisibleInAnalysis } as Field
}

describe("dateOrderSentence", () => {
  it("names the order and asks for ISO dates", () => {
    expect(dateOrderSentence("DMY")).toBe(
      "Dates on these documents are written day first (DD/MM/YYYY); return every date as ISO YYYY-MM-DD."
    )
    expect(dateOrderSentence("MDY")).toContain("month first (MM/DD/YYYY)")
    expect(dateOrderSentence("YMD")).toContain("year first (YYYY/MM/DD)")
  })
})

describe("buildLLMPrompt", () => {
  const fields = [field("issuedAt", "date of the receipt")]

  it("appends the date order sentence once, DMY by default", () => {
    const prompt = buildLLMPrompt("Extract:\n{fields}", fields)
    expect(prompt).toContain("- issuedAt: date of the receipt")
    expect(prompt.split(dateOrderSentence("DMY"))).toHaveLength(2)
  })

  it("uses the given order", () => {
    for (const order of ["DMY", "MDY", "YMD"] as const) {
      const prompt = buildLLMPrompt("{fields}", fields, [], [], order)
      expect(prompt).toContain(dateOrderSentence(order))
    }
    expect(buildLLMPrompt("{fields}", fields, [], [], "MDY")).not.toContain("DD/MM/YYYY")
  })

  it("asks for every line, discounts and fees included, when items are extracted", () => {
    const prompt = buildLLMPrompt("{fields}", [...fields, field("items", "line items")])
    expect(prompt.split(ITEMS_RECONCILE_SENTENCE)).toHaveLength(2)
    expect(ITEMS_RECONCILE_SENTENCE).toContain("negative total, subCategory discount")
    expect(ITEMS_RECONCILE_SENTENCE).toContain("subCategory fees")
    expect(ITEMS_RECONCILE_SENTENCE).toContain("add up to the receipt total")
  })

  it("leaves the items sentence out when items are not extracted", () => {
    expect(buildLLMPrompt("{fields}", fields)).not.toContain(ITEMS_RECONCILE_SENTENCE)
    expect(buildLLMPrompt("{fields}", [...fields, field("items", null)])).not.toContain(ITEMS_RECONCILE_SENTENCE)
  })
})

describe("buildItemsOnlyPrompt", () => {
  it("states the receipt total in major units with the currency", () => {
    const prompt = buildItemsOnlyPrompt("line items", 12345, "NZD")
    expect(prompt).toContain("The receipt total is 123.45 NZD.")
    expect(prompt).toContain("items: line items")
  })

  it("leaves the currency out when unknown and the total out when null", () => {
    expect(buildItemsOnlyPrompt("line items", 500, null)).toContain("The receipt total is 5.00.")
    expect(buildItemsOnlyPrompt("line items", null, "NZD")).not.toContain("receipt total is")
  })

  it("asks for discounts and fees as their own lines once", () => {
    const prompt = buildItemsOnlyPrompt("line items", 1000, "NZD")
    expect(prompt.split(ITEMS_RECONCILE_SENTENCE)).toHaveLength(2)
  })

  it("asks for major units, not cents", () => {
    expect(buildItemsOnlyPrompt("line items", 1000, "NZD")).toContain("never in cents")
  })
})
