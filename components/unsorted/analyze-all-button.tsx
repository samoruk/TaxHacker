"use client"

import { Button } from "@/components/ui/button"
import { useAnalyzeQueue } from "@/components/unsorted/analyze-queue"
import { Brain, Loader2 } from "lucide-react"
import { ReactNode } from "react"

export function AnalyzeAllButton(): ReactNode {
  const { fileIds, jobs, enqueueAll, isEligible } = useAnalyzeQueue()
  const busyCount = fileIds.filter((fileId) => {
    const status = jobs[fileId]?.status
    return status === "queued" || status === "running"
  }).length
  const eligibleCount = fileIds.filter(isEligible).length

  if (fileIds.length === 0) return null

  return (
    <Button onClick={enqueueAll} disabled={eligibleCount === 0}>
      {busyCount > 0 ? <Loader2 className="h-4 w-4 animate-spin" /> : <Brain className="h-4 w-4" />}
      {eligibleCount > 0
        ? `Analyze all (${eligibleCount})`
        : busyCount > 0
          ? `Analyzing ${busyCount}…`
          : "All analyzed"}
    </Button>
  )
}
