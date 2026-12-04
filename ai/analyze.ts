import { ActionState } from "@/lib/actions"
import OpenAI from "openai"
import { analyzeWithAnthropic } from "./anthropic"
import { AnalyzeAttachment } from "./attachments"
import type { LLMConfig } from "./llm-config"

export type UncertainField = {
  field: string
  reason: string
}

export type AnalysisOutput = Record<string, unknown> & { _uncertain_fields?: UncertainField[] }

export type AnalysisResult = {
  output: AnalysisOutput
  tokensUsed: number
  // the model that actually answered, which can differ from the requested one after a fallback
  model: string
}

export async function analyzeTransaction(
  prompt: string,
  schema: Record<string, unknown>,
  attachments: AnalyzeAttachment[],
  llmConfig: LLMConfig
): Promise<ActionState<AnalysisResult>> {
  // without pages the model would get only the prompt and invent an extraction
  if (attachments.length === 0) {
    return { success: false, error: "No readable pages in this file" }
  }
  return runStructuredCall(prompt, schema, attachments, llmConfig)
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
  llmConfig: LLMConfig
): Promise<ActionState<AnalysisResult>> {
  if (llmConfig.provider === "anthropic") {
    return analyzeWithAnthropic(prompt, schema, attachments, llmConfig.apiKey, llmConfig.model)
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

    const result = JSON.parse(response.output_text)
    return {
      success: true,
      data: { output: result, tokensUsed: response.usage?.total_tokens || 0, model: response.model },
    }
  } catch (error) {
    console.error("AI Analysis error:", error)
    return {
      success: false,
      error:
        error instanceof Error ? error.message : attachments.length ? "Failed to analyze invoice" : "AI call failed",
    }
  }
}
