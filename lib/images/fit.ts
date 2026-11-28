export const PHOTO_MAX_EDGE = 2400
export const PHOTO_JPEG_QUALITY = 0.85

const TIME_ZONE = "Pacific/Auckland"

export type FittedSize = { width: number; height: number; scaled: boolean }
export type PhotoOutput = { name: string; type: "image/jpeg" | "image/png" }
export type PhotoSource = { format: "web" | "heif" | "other"; transcode: boolean; offerOriginal: boolean }

const WEB_TYPES = new Set(["image/jpeg", "image/png", "image/webp"])
const HEIF_TYPE = /^image\/hei[cf](-sequence)?$/
const HEIF_NAME = /\.hei[cf]s?$/i

// only JPEG/PNG/WebP go up as they are; the server cannot preview HEIC, so its original is never offered
export function photoSource(type: string, name: string): PhotoSource {
  const mime = type.trim().toLowerCase()
  if (WEB_TYPES.has(mime)) return { format: "web", transcode: false, offerOriginal: true }
  if (HEIF_TYPE.test(mime) || HEIF_NAME.test(name.trim())) {
    return { format: "heif", transcode: true, offerOriginal: false }
  }
  return { format: "other", transcode: true, offerOriginal: true }
}

function isPositiveSize(value: number): boolean {
  return Number.isFinite(value) && value > 0
}

// null means the image could not be measured, so the caller treats it as a failed decode
export function fitWithin(width: number, height: number, maxEdge: number): FittedSize | null {
  if (!isPositiveSize(width) || !isPositiveSize(height) || !isPositiveSize(maxEdge)) return null
  const longEdge = Math.max(width, height)
  if (longEdge <= maxEdge) return { width, height, scaled: false }
  const scale = maxEdge / longEdge
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scaled: true,
  }
}

function timestamp(now: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((part) => [part.type, part.value])
  )
  return `${parts.year}${parts.month}${parts.day}-${parts.hour}${parts.minute}${parts.second}`
}

// canvas.toBlob falls back to PNG when the browser cannot encode JPEG; any other type is not a usable photo
export function photoOutput(blobType: string, now: Date): PhotoOutput | null {
  if (blobType === "image/jpeg") return { name: `receipt-${timestamp(now)}.jpg`, type: "image/jpeg" }
  if (blobType === "image/png") return { name: `receipt-${timestamp(now)}.png`, type: "image/png" }
  return null
}
