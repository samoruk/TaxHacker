import { ActionState } from "@/lib/actions"
import { AnalyzedFile, analyzeUnsortedFile } from "@/lib/analyze-file"
import { getCurrentUser } from "@/lib/auth"
import { NextResponse } from "next/server"
import { z } from "zod"

const requestSchema = z.object({ fileId: z.string().uuid() })

// receipt data: keep it out of intermediary caches
const NO_STORE = { "Cache-Control": "no-store" }

function failure(error: string, status: number) {
  return NextResponse.json<ActionState<AnalyzedFile>>({ success: false, error }, { status, headers: NO_STORE })
}

export async function POST(request: Request) {
  // a non-simple content type forces a CORS preflight, so another site cannot spend this user's API tokens
  const contentType = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()
  if (contentType !== "application/json") {
    return failure("Content-Type must be application/json", 415)
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return failure("Request body is not valid JSON", 400)
  }

  const parsed = requestSchema.safeParse(body)
  if (!parsed.success) {
    return failure("fileId must be a UUID", 400)
  }

  const user = await getCurrentUser()
  const { notFound, ...result } = await analyzeUnsortedFile(user, parsed.data.fileId)
  if (notFound) {
    return failure(result.error ?? "File not found", 404)
  }

  return NextResponse.json<ActionState<AnalyzedFile>>(result, { headers: NO_STORE })
}
