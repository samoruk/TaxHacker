"use client"

import { useNotification } from "@/app/(app)/context"
import { uploadFilesAction } from "@/app/(app)/files/actions"
import { Button } from "@/components/ui/button"
import { skippedLabel, skippedLink, UploadResult } from "@/lib/files/upload-result"
import { fitWithin, PHOTO_JPEG_QUALITY, PHOTO_MAX_EDGE, photoOutput, PhotoSource, photoSource } from "@/lib/images/fit"
import { cn } from "@/lib/utils"
import { Camera, Loader2, X } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useRef, useState } from "react"

type DecodedImage = { source: CanvasImageSource; width: number; height: number; release: () => void }

type Status =
  | { kind: "idle" }
  | { kind: "busy"; label: string }
  | { kind: "uploaded"; result: UploadResult }
  | { kind: "refused"; error: string; result: UploadResult | null }
  | { kind: "decodeFailed"; original: File; message: string; offerOriginal: boolean }

class PhotoProcessingError extends Error {}

const FAILURE_MESSAGES: Record<PhotoSource["format"], string> = {
  web: "Could not process this photo on the phone.",
  heif: "This photo format can't be read. Set the camera to Most Compatible / JPEG and take it again.",
  other: "This photo format can't be read on the phone.",
}

async function decodeImage(file: File): Promise<DecodedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })
      return { source: bitmap, width: bitmap.width, height: bitmap.height, release: () => bitmap.close() }
    } catch {
      // some Safari versions reject createImageBitmap for formats an <img> still decodes
    }
  }
  return decodeWithImageElement(file)
}

async function decodeWithImageElement(file: File): Promise<DecodedImage> {
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    return { source: image, width: image.naturalWidth, height: image.naturalHeight, release: () => {} }
  } finally {
    URL.revokeObjectURL(url)
  }
}

function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", PHOTO_JPEG_QUALITY))
}

// small JPEG/PNG/WebP photos go up untouched; large ones and any other format are redrawn and re-encoded
async function preparePhoto(file: File, source: PhotoSource): Promise<File> {
  let decoded: DecodedImage
  try {
    decoded = await decodeImage(file)
  } catch {
    throw new PhotoProcessingError("decode")
  }
  try {
    const size = fitWithin(decoded.width, decoded.height, PHOTO_MAX_EDGE)
    if (!size) throw new PhotoProcessingError("size")
    if (!size.scaled && !source.transcode) return file

    const canvas = document.createElement("canvas")
    canvas.width = size.width
    canvas.height = size.height
    const context = canvas.getContext("2d")
    if (!context) throw new PhotoProcessingError("canvas")
    context.drawImage(decoded.source, 0, 0, size.width, size.height)

    const blob = await canvasToBlob(canvas)
    const output = blob ? photoOutput(blob.type, new Date()) : null
    if (!blob || !output) throw new PhotoProcessingError("encode")
    return new File([blob], output.name, { type: output.type })
  } finally {
    decoded.release()
  }
}

export function TakePhotoButton({ compact = false, className }: { compact?: boolean; className?: string }) {
  const router = useRouter()
  const { showNotification } = useNotification()
  const inputRef = useRef<HTMLInputElement>(null)
  const [status, setStatus] = useState<Status>({ kind: "idle" })
  const busy = status.kind === "busy"

  const openCamera = () => inputRef.current?.click()

  const upload = async (file: File) => {
    setStatus({ kind: "busy", label: "Uploading..." })
    const formData = new FormData()
    formData.append("files", file)
    try {
      const result = await uploadFilesAction(formData)
      if (result.success && result.data) {
        setStatus({ kind: "uploaded", result: result.data })
        showNotification({ code: "sidebar.unsorted", message: "new" })
        setTimeout(() => showNotification({ code: "sidebar.unsorted", message: "" }), 3000)
        // refreshes the unsorted count in place; the photo flow never navigates away
        router.refresh()
      } else {
        setStatus({ kind: "refused", error: result.error || "Upload failed", result: result.data ?? null })
      }
    } catch {
      setStatus({ kind: "refused", error: "Upload failed", result: null })
    }
  }

  const handleChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    // cleared so the same shot can be picked again after a refusal
    event.target.value = ""
    if (!file) return

    setStatus({ kind: "busy", label: "Preparing..." })
    const source = photoSource(file.type, file.name)
    let prepared: File
    try {
      prepared = await preparePhoto(file, source)
    } catch {
      setStatus({
        kind: "decodeFailed",
        original: file,
        message: FAILURE_MESSAGES[source.format],
        offerOriginal: source.offerOriginal,
      })
      return
    }
    await upload(prepared)
  }

  const issues = status.kind === "uploaded" || status.kind === "refused" ? status.result : null

  return (
    <div className={cn("relative", className)}>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={handleChange}
      />

      <Button
        type="button"
        onClick={openCamera}
        disabled={busy}
        size={compact ? "icon" : "default"}
        variant={compact ? "ghost" : "default"}
        aria-label="Take photo"
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Camera />}
        {!compact && <span>{busy ? status.label : "Take photo"}</span>}
      </Button>

      {status.kind !== "idle" && status.kind !== "busy" && (
        <div
          role="status"
          className={cn(
            "flex flex-col gap-2 rounded-md border bg-background p-3 text-sm shadow-sm",
            // the header icon sits near the right edge, so its panel spans the viewport below the fixed menu
            compact ? "fixed inset-x-4 top-16 z-50" : "mt-2 max-w-[calc(100vw-2rem)]"
          )}
        >
          <div className="flex items-start justify-between gap-2">
            <p className={status.kind === "uploaded" ? "font-medium" : "font-medium text-red-500"}>
              {status.kind === "uploaded" && "Uploaded. Take another?"}
              {status.kind === "refused" && status.error}
              {status.kind === "decodeFailed" && status.message}
            </p>
            <button
              type="button"
              aria-label="Dismiss"
              className="text-muted-foreground"
              onClick={() => setStatus({ kind: "idle" })}
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {issues && (issues.skipped.length > 0 || issues.failed.length > 0) && (
            <ul className="space-y-1 text-muted-foreground">
              {issues.skipped.map((file, index) => {
                const href = skippedLink(file)
                return (
                  <li key={`skipped-${index}`}>
                    {skippedLabel(file)}
                    {href && (
                      <>
                        {" "}
                        <Link href={href} className="underline">
                          open
                        </Link>
                      </>
                    )}
                  </li>
                )
              })}
              {issues.failed.map((file, index) => (
                <li key={`failed-${index}`}>
                  {file.name}: {file.error}
                </li>
              ))}
            </ul>
          )}

          <div className="flex flex-wrap gap-2">
            {status.kind === "decodeFailed" && status.offerOriginal && (
              <Button type="button" size="sm" onClick={() => upload(status.original)}>
                Upload original
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant={status.kind === "decodeFailed" ? "outline" : "default"}
              onClick={openCamera}
            >
              <Camera /> {status.kind === "uploaded" ? "Take another" : "Take a new photo"}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
