export type SkippedUpload = {
  name: string
  existingFileId: string | null
  transactionId: string | null
  inUnsorted: boolean
}
export type FailedUpload = { name: string; error: string }
export type UploadResult = { uploaded: number; skipped: SkippedUpload[]; failed: FailedUpload[] }

export function skippedLabel(skipped: SkippedUpload): string {
  if (skipped.transactionId) return `${skipped.name}: already attached to a transaction`
  if (skipped.inUnsorted) return `${skipped.name}: already in Unsorted`
  if (skipped.existingFileId) return `${skipped.name}: already uploaded`
  return `${skipped.name}: same file twice in this upload`
}

export function skippedLink(skipped: SkippedUpload): string | null {
  if (skipped.transactionId) return `/transactions/${skipped.transactionId}`
  if (skipped.inUnsorted) return "/unsorted"
  return null
}

// a batch where nothing new was stored is a refusal, so callers that only look at success do not report it as done
export function uploadOutcome(result: UploadResult): { success: boolean; error: string | null } {
  if (result.uploaded > 0) return { success: true, error: null }
  if (result.skipped.length && !result.failed.length) {
    const names = result.skipped.map((file) => file.name).join(", ")
    return { success: false, error: `Already uploaded, nothing new stored: ${names}` }
  }
  if (result.failed.length) {
    return { success: false, error: result.failed.map((file) => `${file.name}: ${file.error}`).join("; ") }
  }
  return { success: false, error: "No files to upload" }
}
