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

export async function shrinkImage(upload: ImageUpload): Promise<ShrinkResult> {
  const original = { ...upload, shrunk: false }
  try {
    const metadata = await sharp(upload.buffer).metadata()
    if (!isShrinkable(metadata)) return original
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
