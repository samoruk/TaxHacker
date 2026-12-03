"use client"

import { deleteReportAction, replaceReportAction, updateReportAction } from "@/app/(app)/reports/actions"
import { ReportTagsEditor } from "@/components/reports/report-tags-editor"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { REPORT_TITLE_MAX_LENGTH } from "@/lib/reports/html"
import { reportDownloadHref, reportRawHref, reportsListHref } from "@/lib/reports/links"
import { TagCount } from "@/lib/reports/tags"
import { checkReportUpload, REPORT_ACCEPT } from "@/lib/reports/upload"
import { ArrowLeft, Download, ExternalLink, FileUp, Loader2, Pencil, Trash2 } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { useRef, useState } from "react"
import { toast } from "sonner"

export type ReportHeaderData = { id: string; title: string; tags: string[]; path: string }

function ReportTitle({ reportId, title }: { reportId: string; title: string }): React.ReactElement {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(title)
  const [isSaving, setIsSaving] = useState(false)

  const start = (): void => {
    setValue(title)
    setEditing(true)
  }

  const save = async (): Promise<void> => {
    if (isSaving) return
    if (value.trim() === title) {
      setEditing(false)
      return
    }
    setIsSaving(true)
    const formData = new FormData()
    formData.set("reportId", reportId)
    formData.set("title", value)
    try {
      const result = await updateReportAction(formData)
      if (result.success) setEditing(false)
      else toast.error(result.error || "Failed to rename the report")
    } catch (error) {
      console.error("Failed to rename report:", error)
      toast.error("Failed to rename the report")
    } finally {
      setIsSaving(false)
    }
  }

  if (!editing) {
    return (
      <div className="flex min-w-0 items-start gap-2">
        <h2 className="text-2xl font-bold tracking-tight break-words min-w-0">{title}</h2>
        <Button type="button" variant="ghost" size="icon" className="shrink-0" aria-label="Rename" onClick={start}>
          <Pencil className="h-4 w-4" />
        </Button>
      </div>
    )
  }

  return (
    <form
      className="flex w-full max-w-2xl flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <Input
        autoFocus
        value={value}
        maxLength={REPORT_TITLE_MAX_LENGTH}
        aria-label="Report title"
        className="min-w-0 flex-1 text-lg font-semibold"
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setEditing(false)
        }}
      />
      <Button type="submit" disabled={isSaving || !value.trim()}>
        {isSaving ? "Saving..." : "Save"}
      </Button>
      <Button type="button" variant="ghost" disabled={isSaving} onClick={() => setEditing(false)}>
        Cancel
      </Button>
    </form>
  )
}

export function ReportHeader({
  report,
  allTags,
  fileMissing,
}: {
  report: ReportHeaderData
  allTags: TagCount[]
  fileMissing: boolean
}): React.ReactElement {
  const router = useRouter()
  const inputRef = useRef<HTMLInputElement>(null)
  const [isReplacing, setIsReplacing] = useState(false)
  const [isDeleting, setIsDeleting] = useState(false)

  const replace = async (file: File): Promise<void> => {
    const check = checkReportUpload({ name: file.name, size: file.size })
    if (!check.ok) {
      toast.error(check.reason)
      return
    }
    setIsReplacing(true)
    const formData = new FormData()
    formData.set("reportId", report.id)
    formData.set("file", file)
    try {
      const result = await replaceReportAction(formData)
      if (!result.success) {
        toast.error(result.error || "Failed to replace the report file")
      } else if (result.data?.path === report.path) {
        toast.info("This file is already the report's current file")
      } else {
        toast.success("Report file replaced")
        router.refresh()
      }
    } catch (error) {
      console.error("Failed to replace report file:", error)
      toast.error("Failed to replace the report file")
    } finally {
      setIsReplacing(false)
    }
  }

  const remove = async (): Promise<void> => {
    if (!confirm("Delete this report and its file permanently?")) return
    setIsDeleting(true)
    const formData = new FormData()
    formData.set("reportId", report.id)
    try {
      const result = await deleteReportAction(formData)
      if (result.success) {
        toast.success("Report deleted")
        router.push(reportsListHref({}))
        return
      }
      toast.error(result.error || "Failed to delete the report")
    } catch (error) {
      console.error("Failed to delete report:", error)
      toast.error("Failed to delete the report")
    }
    setIsDeleting(false)
  }

  const busy = isReplacing || isDeleting

  return (
    <header className="flex flex-col gap-3">
      <Link
        href={reportsListHref({})}
        className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:underline"
      >
        <ArrowLeft className="h-4 w-4" /> Reports
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <ReportTitle key={report.title} reportId={report.id} title={report.title} />
        <div className="flex flex-wrap gap-2">
          <input
            ref={inputRef}
            type="file"
            className="hidden"
            accept={REPORT_ACCEPT}
            onChange={(event) => {
              const file = event.target.files?.[0]
              // cleared so picking the same file again still fires onChange
              event.target.value = ""
              if (file) void replace(file)
            }}
          />
          <Button type="button" variant="outline" disabled={busy} onClick={() => inputRef.current?.click()}>
            {isReplacing ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
            Replace file
          </Button>
          {!fileMissing && (
            <>
              <Button asChild variant="outline">
                <a href={reportDownloadHref(report.id)}>
                  <Download className="h-4 w-4" />
                  Download
                </a>
              </Button>
              <Button asChild variant="outline">
                <a href={reportRawHref(report.id)} target="_blank" rel="noopener noreferrer">
                  <ExternalLink className="h-4 w-4" />
                  Open in new tab
                </a>
              </Button>
            </>
          )}
          <Button type="button" variant="destructive" disabled={busy} onClick={() => void remove()}>
            {isDeleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
            Delete
          </Button>
        </div>
      </div>
      <ReportTagsEditor reportId={report.id} tags={report.tags} allTags={allTags} />
    </header>
  )
}
