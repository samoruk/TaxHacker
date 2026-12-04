import { PHOTO_MAX_EDGE } from "@/lib/images/fit"
import sharp, { Metadata } from "sharp"

const WEBP_QUALITY = 85
const SHRINKABLE_FORMATS = new Set(["jpeg", "png", "webp", "tiff"])

export type ImageUpload = { buffer: Buffer; filename: string; mimetype: string }
export type ShrinkResult = ImageUpload & { shrunk: boolean }

export function webpName(filename: string): string {
  const dot = filename.lastIndexOf(".")
  const base = dot > 0 ? filename.slice(0, dot) : filename
  return `${base}.webp`
}

// sharp keeps only the first frame or page of multi-page input, so those stay as uploaded
export function isShrinkable(metadata: Pick<Metadata, "format" | "pages" | "compression">): boolean {
  if (metadata.pages !== undefined && metadata.pages > 1) return false
  if (SHRINKABLE_FORMATS.has(metadata.format)) return true
  return metadata.format === "heif" && metadata.compression === "av1"
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

// sharp reports an APNG as a single-page png and would keep only its first frame
export function isAnimatedPng(buffer: Buffer): boolean {
  if (buffer.length < PNG_SIGNATURE.length || !buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
    return false
  }
  let offset = PNG_SIGNATURE.length
  while (offset + 8 <= buffer.length) {
    const type = buffer.toString("latin1", offset + 4, offset + 8)
    if (type === "acTL") return true
    if (type === "IDAT") return false
    offset += 12 + buffer.readUInt32BE(offset)
  }
  return false
}

export async function shrinkImage(upload: ImageUpload): Promise<ShrinkResult> {
  const original = { ...upload, shrunk: false }
  try {
    const metadata = await sharp(upload.buffer).metadata()
    if (!isShrinkable(metadata)) return original
    if (metadata.format === "png" && isAnimatedPng(upload.buffer)) return original
    const buffer = await sharp(upload.buffer)
      .rotate()
      .resize(PHOTO_MAX_EDGE, PHOTO_MAX_EDGE, { fit: "inside", withoutEnlargement: true })
      .webp({ quality: WEBP_QUALITY })
      .toBuffer()
    return { buffer, filename: webpName(upload.filename), mimetype: "image/webp", shrunk: true }
  } catch (error) {
    console.error(`Error shrinking image ${upload.filename}:`, error)
    return original
  }
}
