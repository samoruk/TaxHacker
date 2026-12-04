import { ActionState } from "@/lib/actions"
import Anthropic from "@anthropic-ai/sdk"
import type { BetaBase64ImageSource } from "@anthropic-ai/sdk/resources/beta/messages/messages"
import type { AnalysisResult } from "./analyze"
import { AnalyzeAttachment } from "./attachments"

const SUPPORTED_IMAGE_TYPES: BetaBase64ImageSource["media_type"][] = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
]

function isSupportedImageType(contentType: string): contentType is BetaBase64ImageSource["media_type"] {
  return (SUPPORTED_IMAGE_TYPES as string[]).includes(contentType)
}

function supportsFallback(model: string): boolean {
  return !model.toLowerCase().includes("haiku")
}

export async function analyzeWithAnthropic(
  prompt: string,
  schema: Record<string, unknown>,
  attachments: AnalyzeAttachment[],
  apiKey: string,
  model: string
): Promise<ActionState<AnalysisResult>> {
  const unsupported = attachments.find((attachment) => !isSupportedImageType(attachment.contentType))
  if (unsupported) {
    return {
      success: false,
      error: `Unsupported file type for Anthropic: ${unsupported.contentType} (${unsupported.filename})`,
    }
  }

  const client = new Anthropic({ apiKey })

  try {
    const response = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      // a safety decline re-runs on the default fallback model; haiku has none, so it gets the plain call
      ...(supportsFallback(model) ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      output_config: { effort: "medium", format: { type: "json_schema", schema } },
      messages: [
        {
          role: "user",
          content: [
            ...attachments.map((attachment) => ({
              type: "image" as const,
              source: {
                type: "base64" as const,
                media_type: attachment.contentType as BetaBase64ImageSource["media_type"],
                data: attachment.base64,
              },
            })),
            { type: "text" as const, text: prompt },
          ],
        },
      ],
    })

    console.log("Anthropic stop reason:", response.stop_reason, "model:", response.model)
    console.log("Anthropic tokens used:", response.usage)

    const textOnly = attachments.length === 0
    if (response.stop_reason === "refusal") {
      return {
        success: false,
        error: textOnly ? "The model declined to answer" : "The model declined to analyze this document",
      }
    }
    if (response.stop_reason === "max_tokens") {
      return {
        success: false,
        error: textOnly
          ? "The model response was truncated"
          : "The model response was truncated, try a document with fewer pages",
      }
    }

    const textBlock = response.content.find((block) => block.type === "text")
    if (!textBlock || textBlock.type !== "text") {
      return { success: false, error: "The model returned no text output" }
    }

    const output = JSON.parse(textBlock.text) as Record<string, unknown>
    const tokensUsed = response.usage.input_tokens + response.usage.output_tokens
    return { success: true, data: { output, tokensUsed, model: response.model } }
  } catch (error) {
    console.error("Anthropic analysis error:", error)
    if (error instanceof Anthropic.AuthenticationError) {
      return { success: false, error: "Anthropic API key is invalid" }
    }
    if (error instanceof Anthropic.RateLimitError) {
      return { success: false, error: "Anthropic rate limit reached, retry in a moment" }
    }
    if (error instanceof Anthropic.APIError) {
      const status = error.status ? ` ${error.status}` : ""
      return { success: false, error: `Anthropic API error${status}: ${error.message}` }
    }
    return {
      success: false,
      error:
        error instanceof Error ? error.message : attachments.length ? "Failed to analyze invoice" : "AI call failed",
    }
  }
}
