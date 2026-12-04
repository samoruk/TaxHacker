import { ActionState } from "@/lib/actions"
import OpenAI from "openai"
import { analyzeWithAnthropic } from "./anthropic"
import { AnalyzeAttachment } from "./attachments"
import type { LLMConfig } from "./llm-config"
import { AiUsageBreakdown, callFailureMessage, failedWithUsage, openaiUsage, totalTokens } from "./usage"

export type UncertainField = {
  field: string
  reason: string
}

export type AnalysisOutput = Record<string, unknown> & { _uncertain_fields?: UncertainField[] }

export type AnalysisResult = {
  output: AnalysisOutput
  // input + cache read + cache write + output, debited from the token balance
  tokensUsed: number
  usage: AiUsageBreakdown
  // the model that actually answered, which can differ from the requested one after a fallback
  model: string
}

// cache: Anthropic caches the prompt across calls; only Analyze reuses one prompt across many files
export type AnalyzeOptions = { cache?: boolean }

export async function analyzeTransaction(
  prompt: string,
  schema: Record<string, unknown>,
  attachments: AnalyzeAttachment[],
  llmConfig: LLMConfig,
  options: AnalyzeOptions = {}
): Promise<ActionState<AnalysisResult>> {
  // without pages the model would get only the prompt and invent an extraction
  if (attachments.length === 0) {
    return { success: false, error: "No readable pages in this file" }
  }
  return runStructuredCall(prompt, schema, attachments, llmConfig, options)
}

// text-only structured call (no document), e.g. grouping existing product names
export async function analyzeText(
  prompt: string,
  schema: Record<string, unknown>,
  llmConfig: LLMConfig
): Promise<ActionState<AnalysisResult>> {
  return runStructuredCall(prompt, schema, [], llmConfig)
}

async function runStructuredCall(
  prompt: string,
  schema: Record<string, unknown>,
  attachments: AnalyzeAttachment[],
  llmConfig: LLMConfig,
  options: AnalyzeOptions = {}
): Promise<ActionState<AnalysisResult>> {
  if (llmConfig.provider === "anthropic") {
    return analyzeWithAnthropic(prompt, schema, attachments, llmConfig.apiKey, llmConfig.model, options)
  }

  const openai = new OpenAI({
    apiKey: llmConfig.apiKey,
  })
  console.log("RUNNING AI ANALYSIS")
  console.log("PROMPT:", prompt)
  console.log("SCHEMA:", schema)

  try {
    const response = await openai.responses.create({
      model: llmConfig.model,
      input: [
        {
          role: "user",
          content: prompt,
        },
        ...(attachments.length
          ? [
              {
                role: "user" as const,
                content: attachments.map((attachment) => ({
                  type: "input_image" as const,
                  detail: "auto" as const,
                  image_url: `data:${attachment.contentType};base64,${attachment.base64}`,
                })),
              },
            ]
          : []),
      ],
      text: {
        format: {
          type: "json_schema",
          name: attachments.length ? "transaction" : "result",
          schema: schema,
          strict: true,
        },
      },
    })

    console.log("ChatGPT response:", response.output_text)
    console.log("ChatGPT tokens used:", response.usage)

    const usage = openaiUsage(response.usage)
    const model = response.model
    const textOnly = attachments.length === 0
    const refused =
      response.incomplete_details?.reason === "content_filter" ||
      response.output.some(
        (item) => item.type === "message" && item.content.some((content) => content.type === "refusal")
      )
    if (refused) return failedWithUsage(callFailureMessage("refusal", textOnly), usage, model)
    if (response.incomplete_details?.reason === "max_output_tokens") {
      return failedWithUsage(callFailureMessage("truncated", textOnly), usage, model)
    }
    if (!response.output_text) return failedWithUsage(callFailureMessage("no-text", textOnly), usage, model)

    let output: AnalysisOutput
    try {
      output = JSON.parse(response.output_text)
    } catch (error) {
      console.error("OpenAI returned malformed JSON:", error)
      return failedWithUsage(callFailureMessage("bad-json", textOnly), usage, model)
    }
    return { success: true, data: { output, tokensUsed: totalTokens(usage), usage, model } }
  } catch (error) {
    console.error("AI Analysis error:", error)
    return {
      success: false,
      error:
        error instanceof Error ? error.message : attachments.length ? "Failed to analyze invoice" : "AI call failed",
    }
  }
}
