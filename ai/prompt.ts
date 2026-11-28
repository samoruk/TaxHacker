import { Category, Field, Project } from "@prisma/client"
import { UNCERTAIN_FIELDS_KEY, uncertainFieldCodes } from "./schema"

export function buildLLMPrompt(
  promptTemplate: string,
  fields: Field[],
  categories: Category[] = [],
  projects: Project[] = []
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

  const uncertainCodes = uncertainFieldCodes(fields)
  if (uncertainCodes.length > 0) {
    prompt +=
      `\n\nIn ${UNCERTAIN_FIELDS_KEY}, include an entry for each eligible field (${uncertainCodes.join(", ")}) ` +
      "that is ambiguous, cut off, or unreadable, with a short reason; return an empty list when confident. " +
      "Never list line items."
  }

  return prompt
}
