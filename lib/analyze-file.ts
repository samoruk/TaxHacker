import { AnalysisOutput, AnalysisResult, analyzeTransaction } from "@/ai/analyze"
import { AnalyzeAttachment, loadAttachmentsForAI } from "@/ai/attachments"
import { getLLMConfig } from "@/ai/llm-config"
import { llmProviderName, LLMProvider } from "@/ai/llm-defaults"
import { AI_MODEL_PRICES_SETTING, parsePriceOverrides } from "@/ai/pricing"
import { buildLLMPrompt } from "@/ai/prompt"
import { fieldsToJsonSchema, uncertainFieldCodes } from "@/ai/schema"
import { ActionState } from "@/lib/actions"
import { AiCallResult, RequestedModel, usageRow } from "@/lib/ai-usage/record"
import { AiUsageKind, AiUsageRow } from "@/lib/ai-usage/row"
import config from "@/lib/config"
import { applyIssuedAtChecks, DateOrder, parseDateOrder } from "@/lib/dates/check-issued-at"
import { recentProductNames } from "@/lib/items/aggregate"
import { createAiUsage } from "@/models/ai-usage"
import { getCategories } from "@/models/categories"
import { DEFAULT_PROMPT_ANALYSE_NEW_FILE } from "@/models/defaults"
import { getFields } from "@/models/fields"
import { getFileById, saveFileAnalysis } from "@/models/files"
import { getProjects } from "@/models/projects"
import { getSettings, SettingsMap } from "@/models/settings"
import { getProductItemRows } from "@/models/transaction-items"
import { updateUser } from "@/models/users"
import { Field, Prisma, User } from "@prisma/client"

// stored is false when the result could not be written to the file, so it lives only in the open page
export type AnalyzedFile = AnalysisResult & { stored: boolean }

export type AnalyzeFileResult = ActionState<AnalyzedFile> & { notFound?: boolean }

const STORE_ATTEMPTS = 3

// stored in files.analysis; item values stay raw major units so Save converts to cents once
export type FileAnalysis = {
  output: AnalysisOutput
  tokensUsed: number
  provider: LLMProvider
  model: string
  analyzedAt: string
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function isValidOutput(output: unknown): output is AnalysisOutput {
  if (!isPlainObject(output)) return false
  return Object.entries(output).every(([code, value]) => {
    if (code === "items") return Array.isArray(value) && value.every(isPlainObject)
    if (code === "_uncertain_fields") {
      return (
        Array.isArray(value) &&
        value.every((flag) => isPlainObject(flag) && typeof flag.field === "string" && typeof flag.reason === "string")
      )
    }
    // header fields go straight into form inputs
    return value === null || ["string", "number", "boolean"].includes(typeof value)
  })
}

// validates both DB rows and backup payloads, so a malformed draft is skipped instead of crashing Unsorted
export function parseFileAnalysis(value: unknown): FileAnalysis | null {
  if (!isPlainObject(value)) return null
  const { output, tokensUsed, provider, model, analyzedAt } = value
  if (!isValidOutput(output)) return null
  return {
    output,
    tokensUsed: typeof tokensUsed === "number" ? tokensUsed : 0,
    provider: provider === "anthropic" ? "anthropic" : "openai",
    model: typeof model === "string" ? model : "",
    analyzedAt: typeof analyzedAt === "string" ? analyzedAt : "",
  }
}

async function storeFileAnalysis(fileId: string, userId: string, analysis: FileAnalysis): Promise<number | null> {
  for (let attempt = 1; attempt <= STORE_ATTEMPTS; attempt++) {
    try {
      return await saveFileAnalysis(fileId, userId, analysis as unknown as Prisma.InputJsonValue)
    } catch (error) {
      console.error(`Failed to store analysis result (attempt ${attempt}/${STORE_ATTEMPTS}):`, error)
      if (attempt < STORE_ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, 250 * attempt))
    }
  }
  return null
}

// runs after the result is stored and never throws: a failed debit or usage write must not lose a paid-for result
// returns the usage row it built, so a caller can show the call's cost
export async function recordAiCall(
  userId: string,
  kind: AiUsageKind,
  requested: RequestedModel,
  result: AiCallResult,
  { debit = true }: { debit?: boolean } = {}
): Promise<AiUsageRow | null> {
  const tokensUsed = result.data?.tokensUsed ?? 0
  if (debit && tokensUsed > 0) {
    try {
      await updateUser(userId, { tokenBalance: { decrement: tokensUsed } })
    } catch (error) {
      console.error(`Failed to debit ${tokensUsed} AI tokens:`, error)
    }
  }
  let row: AiUsageRow | null = null
  try {
    const settings = await getSettings(userId)
    row = usageRow(userId, kind, requested, result, parsePriceOverrides(settings[AI_MODEL_PRICES_SETTING]))
    if (row) await createAiUsage(row)
  } catch (error) {
    console.error(`Failed to record AI usage (${kind}):`, error)
  }
  return row
}

export type AnalyzePrompt = {
  prompt: string
  schema: Record<string, unknown>
  fields: Field[]
  dateOrder: DateOrder
}

// shared by Analyze and Compare models, so a compared model reads exactly the prompt Analyze sends
export async function buildAnalyzePrompt(userId: string, settings: SettingsMap): Promise<AnalyzePrompt> {
  const [fields, categories, projects, productRows] = await Promise.all([
    getFields(userId),
    getCategories(userId),
    getProjects(userId),
    getProductItemRows(userId),
  ])
  const dateOrder = parseDateOrder(settings.receipt_date_order)
  const prompt = buildLLMPrompt(
    settings.prompt_analyse_new_file || DEFAULT_PROMPT_ANALYSE_NEW_FILE,
    fields,
    categories,
    projects,
    dateOrder,
    recentProductNames(productRows)
  )
  return { prompt, schema: fieldsToJsonSchema(fields), fields, dateOrder }
}

// not a "use server" module on purpose: it trusts its user argument, so it must never become a client-callable action
export async function analyzeUnsortedFile(user: User, fileId: string): Promise<AnalyzeFileResult> {
  const file = await getFileById(fileId, user.id)
  if (!file || file.userId !== user.id || file.isReviewed) {
    return { success: false, notFound: true, error: "File not found or does not belong to the user" }
  }

  const settings = await getSettings(user.id)
  const llmConfig = getLLMConfig(settings)
  if (!llmConfig.apiKey) {
    return { success: false, error: `${llmProviderName(llmConfig.provider)} API key is not set` }
  }

  if (!config.selfHosted.isEnabled && (user.tokenBalance ?? 0) < 0) {
    return { success: false, error: "You used all your AI tokens, please upgrade your account" }
  }

  let attachments: AnalyzeAttachment[] = []
  try {
    attachments = await loadAttachmentsForAI(user, file)
  } catch (error) {
    console.error("Failed to retrieve files:", error)
    return { success: false, error: "Failed to retrieve files: " + error }
  }

  const { prompt, schema, fields, dateOrder } = await buildAnalyzePrompt(user.id, settings)

  const results = await analyzeTransaction(prompt, schema, attachments, llmConfig, { cache: true })

  console.log("Analysis results:", results)

  // a failed (re-)analysis returns here and leaves the previously stored result untouched
  if (!results.success || !results.data) {
    await recordAiCall(user.id, "analyze", llmConfig, results)
    return { success: false, error: results.error }
  }

  const output = applyIssuedAtChecks(results.data.output, {
    eligible: uncertainFieldCodes(fields).includes("issuedAt"),
    uploadedAt: file.createdAt,
    order: dateOrder,
  })

  const analysis: FileAnalysis = {
    output,
    tokensUsed: results.data.tokensUsed,
    provider: llmConfig.provider,
    model: results.data.model,
    analyzedAt: new Date().toISOString(),
  }
  // only the DB write is retried: a second provider call would bill the user again
  const stored = await storeFileAnalysis(file.id, user.id, analysis)
  await recordAiCall(user.id, "analyze", llmConfig, results)
  if (stored === 0) {
    return {
      success: false,
      error: "This file was saved or deleted while it was being analyzed, the result was discarded",
    }
  }

  return { success: true, data: { ...results.data, output, stored: stored !== null } }
}
