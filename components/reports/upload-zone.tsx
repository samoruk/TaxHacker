"use client"

import { uploadReportsAction } from "@/app/(app)/reports/actions"
import { Button } from "@/components/ui/button"
import { reportHref } from "@/lib/reports/links"
import { checkReportUpload, mergeUploadResults, REPORT_ACCEPT, ReportUploadResult } from "@/lib/reports/upload"
import { cn } from "@/lib/utils"
import { CloudUpload, Loader2 } from "lucide-react"
import Link from "next/link"
import { useRef, useState } from "react"

const UPLOAD_FAILED = "Upload failed"

function UploadResultLine({ result }: { result: ReportUploadResult }): React.ReactElement {
  if (result.status === "added") {
    return (
      <li>
        <span className="font-medium">{result.name}</span>: added{" "}
        <Link href={reportHref(result.id)} className="underline">
          open
        </Link>
      </li>
    )
  }
  if (result.status === "duplicate") {
    return (
      <li>
        <span className="font-medium">{result.name}</span>: already in Reports{" "}
        <Link href={reportHref(result.existingId)} className="underline">
          open
        </Link>
      </li>
    )
  }
  return (
    <li className="text-red-500">
      <span className="font-medium">{result.name}</span>: {result.reason}
    </li>
  )
}

export function UploadZone(): React.ReactElement {
  const inputRef = useRef<HTMLInputElement>(null)
  const dragDepth = useRef(0)
  const [isDragging, setIsDragging] = useState(false)
  const [isUploading, setIsUploading] = useState(false)
  const [results, setResults] = useState<ReportUploadResult[]>([])

  const upload = async (files: File[]): Promise<void> => {
    if (!files.length || isUploading) return
    setIsUploading(true)
    setResults([])

    // refused files never travel to the server; the rest wait for its per-file answer
    const formData = new FormData()
    const local = files.map((file): ReportUploadResult | string => {
      const check = checkReportUpload({ name: file.name, size: file.size })
      if (!check.ok) return { name: file.name, status: "rejected", reason: check.reason }
      formData.append("files", file)
      return file.name
    })

    let server: ReportUploadResult[] = []
    let reason = UPLOAD_FAILED
    try {
      if (local.some((entry) => typeof entry === "string")) {
        const response = await uploadReportsAction(formData)
        server = response.data ?? []
        reason = response.error || UPLOAD_FAILED
      }
    } catch (uploadError) {
      console.error("Report upload error:", uploadError)
    }
    setResults(mergeUploadResults(local, server, reason))
    setIsUploading(false)
  }

  const handleDragEnter = (event: React.DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    if (![...event.dataTransfer.types].includes("Files")) return
    dragDepth.current++
    setIsDragging(true)
  }

  const handleDragLeave = (event: React.DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    dragDepth.current = Math.max(0, dragDepth.current - 1)
    if (dragDepth.current === 0) setIsDragging(false)
  }

  const handleDrop = (event: React.DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    dragDepth.current = 0
    setIsDragging(false)
    void upload([...event.dataTransfer.files])
  }

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>): void => {
    const files = [...(event.target.files ?? [])]
    // cleared so picking the same file again after a refusal still fires onChange
    event.target.value = ""
    void upload(files)
  }

  return (
    <div className="flex flex-col gap-3">
      <div
        onDragEnter={handleDragEnter}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          "flex flex-col items-center justify-center gap-3 rounded-lg border-2 border-dashed p-6 text-center transition-colors",
          isDragging ? "border-primary bg-primary/5" : "border-muted-foreground/25"
        )}
      >
        <CloudUpload className="h-8 w-8 text-muted-foreground" />
        <p className="text-sm text-muted-foreground">Drop .html files here, or</p>
        <input
          ref={inputRef}
          type="file"
          className="hidden"
          multiple
          accept={REPORT_ACCEPT}
          onChange={handleFileChange}
        />
        <Button type="button" variant="outline" disabled={isUploading} onClick={() => inputRef.current?.click()}>
          {isUploading ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              Uploading...
            </>
          ) : (
            "Choose files"
          )}
        </Button>
      </div>
      {results.length > 0 && (
        <ul className="flex flex-col gap-1 text-sm">
          {results.map((result, index) => (
            <UploadResultLine key={`${index}-${result.name}`} result={result} />
          ))}
        </ul>
      )}
    </div>
  )
}
