import { describe, expect, it } from "vitest"
import { buildLLMPrompt, dateOrderSentence } from "@/ai/prompt"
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
})
