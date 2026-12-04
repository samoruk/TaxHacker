import type {
  BetaBase64ImageSource,
  BetaImageBlockParam,
  BetaTextBlockParam,
  BetaUserMessageParam,
} from "@anthropic-ai/sdk/resources/beta/messages/messages"
import type { AnalyzeAttachment } from "./attachments"

export type AnthropicRequestParts = {
  system?: BetaTextBlockParam[]
  messages: BetaUserMessageParam[]
}

function imageBlock(attachment: AnalyzeAttachment): BetaImageBlockParam {
  return {
    type: "image",
    source: {
      type: "base64",
      media_type: attachment.contentType as BetaBase64ImageSource["media_type"],
      data: attachment.base64,
    },
  }
}

// the cached prefix is the prompt alone, so it must come before the images, which change every call
export function buildAnthropicMessages(
  prompt: string,
  attachments: AnalyzeAttachment[],
  { cache = false }: { cache?: boolean } = {}
): AnthropicRequestParts {
  const images = attachments.map(imageBlock)
  if (cache && images.length) {
    return {
      system: [{ type: "text", text: prompt, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: images }],
    }
  }
  return { messages: [{ role: "user", content: [...images, { type: "text", text: prompt }] }] }
}
