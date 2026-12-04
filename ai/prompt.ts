import { DATE_ORDER_LABELS, DateOrder, DEFAULT_DATE_ORDER } from "@/lib/dates/check-issued-at"
import { Category, Field, Project } from "@prisma/client"
import { UNCERTAIN_FIELDS_KEY, uncertainFieldCodes } from "./schema"

export const ITEMS_RECONCILE_SENTENCE =
  "In items, list every line of the receipt, including discounts and promo savings " +
  "(negative total, subCategory discount) and fees (subCategory fees), so the item totals add up to the receipt total."

export function buildItemsOnlyPrompt(
  itemsPrompt: string,
  totalCents: number | null,
  currencyCode: string | null
): string {
  const parts = [
    "Read the attached receipt and return only its line items.",
    `items: ${itemsPrompt}`,
    "Give every quantity and money amount as a plain number in major units, e.g. 4.99, never in cents.",
  ]
  if (totalCents !== null) {
    const currency = currencyCode ? ` ${currencyCode}` : ""
    parts.push(`The receipt total is ${(totalCents / 100).toFixed(2)}${currency}.`)
  }
  parts.push(ITEMS_RECONCILE_SENTENCE)
  return parts.join("\n\n")
}

export function dateOrderSentence(order: DateOrder): string {
  return `Dates on these documents are written ${DATE_ORDER_LABELS[order]}; return every date as ISO YYYY-MM-DD.`
}

export function buildLLMPrompt(
  promptTemplate: string,
  fields: Field[],
  categories: Category[] = [],
  projects: Project[] = [],
  dateOrder: DateOrder = DEFAULT_DATE_ORDER
) {
  let prompt = promptTemplate

  prompt = prompt.replace(
    "{fields}",
    fields
      .filter((field) => field.llm_prompt)
      .map((field) => `- ${field.code}: ${field.llm_prompt}`)
      .join("\n")
  )

  prompt = prompt.replace(
    "{categories}",
    categories
      .filter((category) => category.llm_prompt)
      .map((category) => `- ${category.code}: for ${category.llm_prompt}`)
      .join("\n")
  )

  prompt = prompt.replace(
    "{projects}",
    projects
      .filter((project) => project.llm_prompt)
      .map((project) => `- ${project.code}: for ${project.llm_prompt}`)
      .join("\n")
  )

  prompt = prompt.replace("{categories.code}", categories.map((category) => `${category.code}`).join(", "))
  prompt = prompt.replace("{projects.code}", projects.map((project) => `${project.code}`).join(", "))

  prompt += `\n\n${dateOrderSentence(dateOrder)}`

  if (fields.some((field) => field.code === "items" && field.llm_prompt)) {
    prompt += `\n\n${ITEMS_RECONCILE_SENTENCE}`
  }

  const uncertainCodes = uncertainFieldCodes(fields)
  if (uncertainCodes.length > 0) {
    prompt +=
      `\n\nIn ${UNCERTAIN_FIELDS_KEY}, include an entry for each eligible field (${uncertainCodes.join(", ")}) ` +
      "that is ambiguous, cut off, or unreadable, with a short reason; return an empty list when confident. " +
      "Never list line items."
  }

  return prompt
}
