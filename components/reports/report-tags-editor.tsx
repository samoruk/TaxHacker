"use client"

import { updateReportAction } from "@/app/(app)/reports/actions"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { reportsListHref } from "@/lib/reports/links"
import { normalizeTags, REPORT_TAG_MAX_LENGTH, REPORT_TAGS_MAX, TagCount, tagSuggestions } from "@/lib/reports/tags"
import { Loader2, Plus, X } from "lucide-react"
import Link from "next/link"
import { useEffect, useState } from "react"
import { toast } from "sonner"

export function ReportTagsEditor({
  reportId,
  tags,
  allTags,
}: {
  reportId: string
  tags: string[]
  allTags: TagCount[]
}): React.ReactElement {
  const [current, setCurrent] = useState(tags)
  const [adding, setAdding] = useState(false)
  const [input, setInput] = useState("")
  const [isSaving, setIsSaving] = useState(false)

  // the server's answer after a save or a refresh wins over the local copy
  const tagsKey = tags.join("\n")
  useEffect(() => {
    setCurrent(tagsKey ? tagsKey.split("\n") : [])
  }, [tagsKey])

  const save = async (next: string[]): Promise<void> => {
    const previous = current
    setCurrent(next)
    setIsSaving(true)
    const formData = new FormData()
    formData.set("reportId", reportId)
    // an empty entry still sends the field, so removing the last tag clears the list
    if (!next.length) formData.append("tags", "")
    for (const tag of next) formData.append("tags", tag)
    try {
      const result = await updateReportAction(formData)
      if (!result.success) {
        setCurrent(previous)
        toast.error(result.error || "Failed to save the tags")
      }
    } catch (error) {
      console.error("Failed to save report tags:", error)
      setCurrent(previous)
      toast.error("Failed to save the tags")
    } finally {
      setIsSaving(false)
    }
  }

  const add = (value: string): void => {
    if (isSaving) return
    const next = normalizeTags([...current, value])
    setInput("")
    if (next.length === current.length) return
    void save(next)
  }

  const remove = (tag: string): void => {
    if (isSaving) return
    void save(current.filter((existing) => existing !== tag))
  }

  const close = (): void => {
    setAdding(false)
    setInput("")
  }

  const suggestions = adding ? tagSuggestions(allTags, current, input) : []
  const full = current.length >= REPORT_TAGS_MAX

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {current.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 rounded-md bg-secondary pl-2 pr-1 py-0.5 text-xs text-secondary-foreground"
          >
            <Link href={reportsListHref({ tag })} className="hover:underline">
              {tag}
            </Link>
            <button
              type="button"
              aria-label={`Remove tag ${tag}`}
              disabled={isSaving}
              onClick={() => remove(tag)}
              className="rounded-sm p-0.5 hover:bg-background/60 disabled:opacity-50"
            >
              <X className="h-3 w-3" />
            </button>
          </span>
        ))}
        {!adding && !full && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-6 px-2 text-xs"
            onClick={() => setAdding(true)}
          >
            <Plus className="h-3 w-3" /> Tag
          </Button>
        )}
        {isSaving && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
      </div>
      {adding && (
        <div className="flex flex-col gap-2">
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              add(input)
            }}
          >
            <Input
              autoFocus
              value={input}
              maxLength={REPORT_TAG_MAX_LENGTH}
              placeholder="New tag"
              aria-label="New tag"
              className="h-8 max-w-xs"
              disabled={full}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") close()
              }}
            />
            <Button type="submit" size="sm" disabled={isSaving || full || !input.trim()}>
              Add
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={close}>
              Done
            </Button>
          </form>
          {suggestions.length > 0 && !full && (
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-xs text-muted-foreground">Suggestions:</span>
              {suggestions.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  disabled={isSaving}
                  onClick={() => add(tag)}
                  className="rounded-md border bg-background px-2 py-0.5 text-xs hover:bg-secondary disabled:opacity-50"
                >
                  {tag}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
