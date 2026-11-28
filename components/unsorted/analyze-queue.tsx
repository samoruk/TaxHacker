"use client"

import { ActionState } from "@/lib/actions"
import type { AnalyzedFile } from "@/lib/analyze-file"
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"

const MAX_IN_FLIGHT = 3

export type AnalyzeJobStatus = "idle" | "queued" | "running" | "done" | "failed"

export type AnalyzeJob = {
  status: AnalyzeJobStatus
  jobId?: number
  error?: string
}

export type StoredAnalysis = {
  jobId: number
  result: AnalyzedFile
}

type ResultListener = (analysis: StoredAnalysis) => void

type AnalyzeQueueContextValue = {
  fileIds: string[]
  jobs: Record<string, AnalyzeJob>
  enqueue: (fileId: string) => void
  enqueueAll: () => void
  isEligible: (fileId: string) => boolean
  subscribe: (fileId: string, listener: ResultListener) => () => void
  getResult: (fileId: string) => StoredAnalysis | undefined
  getLatestResult: (fileId: string) => StoredAnalysis | undefined
}

const IDLE_JOB: AnalyzeJob = { status: "idle" }

const AnalyzeQueueContext = createContext<AnalyzeQueueContextValue | null>(null)

async function requestAnalysis(fileId: string): Promise<ActionState<AnalyzedFile>> {
  try {
    const response = await fetch("/unsorted/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileId }),
    })

    // the route answers every outcome (400/404/415 included) as ActionState JSON; anything else is e.g. a login redirect
    const contentType = response.headers.get("content-type") ?? ""
    if (!contentType.includes("application/json")) {
      return { success: false, error: `Unexpected response from server (${response.status}), are you still logged in?` }
    }

    const body = (await response.json()) as ActionState<AnalyzedFile>
    if (!body.success || !body.data) {
      return { success: false, error: body.error || "Something went wrong..." }
    }
    return body
  } catch (error) {
    console.error("Analysis request failed:", error)
    return { success: false, error: error instanceof Error ? error.message : "Analysis failed" }
  }
}

export function AnalyzeQueueProvider({
  fileIds,
  analyzedFileIds,
  children,
}: {
  fileIds: string[]
  analyzedFileIds: string[]
  children: ReactNode
}): ReactNode {
  const [jobs, setJobs] = useState<Record<string, AnalyzeJob>>({})
  // refs mirror the state so enqueueAll and the pump see statuses set earlier in the same tick
  const jobsRef = useRef<Map<string, AnalyzeJob>>(new Map())
  const pendingRef = useRef<{ fileId: string; jobId: number }[]>([])
  const inFlightRef = useRef(0)
  const nextJobIdRef = useRef(1)
  const mountedRef = useRef(false)
  const listenersRef = useRef<Map<string, ResultListener>>(new Map())
  // kept so a form that was not subscribed when its job finished (remounted, not yet mounted) still gets the result
  const resultsRef = useRef<Map<string, StoredAnalysis>>(new Map())
  const fileIdsRef = useRef(fileIds)
  fileIdsRef.current = fileIds
  const analyzedFileIdSet = useMemo(() => new Set(analyzedFileIds), [analyzedFileIds])
  // successes this session count as stored before the page props catch up, and stay so after a failed re-analysis
  const locallyAnalyzedRef = useRef<Set<string>>(new Set())

  const setJob = useCallback((fileId: string, job: AnalyzeJob) => {
    jobsRef.current.set(fileId, job)
    if (mountedRef.current) {
      setJobs((prev) => ({ ...prev, [fileId]: job }))
    }
  }, [])

  const pump = useCallback(() => {
    while (mountedRef.current && inFlightRef.current < MAX_IN_FLIGHT && pendingRef.current.length > 0) {
      const { fileId, jobId } = pendingRef.current.shift()!
      inFlightRef.current++
      setJob(fileId, { status: "running", jobId })

      void requestAnalysis(fileId).then((result) => {
        try {
          if (!mountedRef.current) return
          if (result.success && result.data) {
            const analysis = { jobId, result: result.data }
            resultsRef.current.set(fileId, analysis)
            // an unsaved result is gone after a reload, so the file stays eligible for "Analyze all"
            if (result.data.stored) locallyAnalyzedRef.current.add(fileId)
            setJob(fileId, { status: "done", jobId })
            listenersRef.current.get(fileId)?.(analysis)
          } else {
            setJob(fileId, { status: "failed", jobId, error: result.error || "Something went wrong..." })
          }
        } catch (error) {
          console.error("Applying analysis result failed:", error)
        } finally {
          inFlightRef.current--
          pump()
        }
      })
    }
  }, [setJob])

  const enqueue = useCallback(
    (fileId: string) => {
      const status = jobsRef.current.get(fileId)?.status
      if (status === "queued" || status === "running") return
      const jobId = nextJobIdRef.current++
      pendingRef.current.push({ fileId, jobId })
      setJob(fileId, { status: "queued", jobId })
      pump()
    },
    [pump, setJob]
  )

  // the one predicate behind both the "Analyze all (N)" count and enqueueAll; per-file re-analysis ignores it
  const isEligible = useCallback(
    (fileId: string) => {
      if (analyzedFileIdSet.has(fileId) || locallyAnalyzedRef.current.has(fileId)) return false
      const status = jobsRef.current.get(fileId)?.status
      return status !== "queued" && status !== "running"
    },
    [analyzedFileIdSet]
  )

  const enqueueAll = useCallback(() => {
    for (const fileId of fileIdsRef.current) {
      if (isEligible(fileId)) enqueue(fileId)
    }
  }, [enqueue, isEligible])

  const subscribe = useCallback((fileId: string, listener: ResultListener) => {
    listenersRef.current.set(fileId, listener)
    return () => {
      if (listenersRef.current.get(fileId) === listener) listenersRef.current.delete(fileId)
    }
  }, [])

  // a re-analysis that is running or failed must not let a remounted form replay the previous success
  const getResult = useCallback((fileId: string) => {
    const stored = resultsRef.current.get(fileId)
    const current = jobsRef.current.get(fileId)
    return stored && current?.status === "done" && current.jobId === stored.jobId ? stored : undefined
  }, [])

  // a remounting form starts from the last success even while a later re-analysis runs or after it failed
  const getLatestResult = useCallback((fileId: string) => resultsRef.current.get(fileId), [])

  useEffect(() => {
    mountedRef.current = true
    const currentJobs = jobsRef.current
    const pending = pendingRef
    return () => {
      mountedRef.current = false
      // running requests finish (their tokens are already spent); queued ones are dropped
      for (const { fileId } of pending.current) currentJobs.delete(fileId)
      pending.current = []
    }
  }, [])

  const value = useMemo(
    () => ({ fileIds, jobs, enqueue, enqueueAll, isEligible, subscribe, getResult, getLatestResult }),
    [fileIds, jobs, enqueue, enqueueAll, isEligible, subscribe, getResult, getLatestResult]
  )

  return <AnalyzeQueueContext.Provider value={value}>{children}</AnalyzeQueueContext.Provider>
}

export function useAnalyzeQueue(): AnalyzeQueueContextValue {
  const context = useContext(AnalyzeQueueContext)
  if (!context) throw new Error("useAnalyzeQueue must be used inside AnalyzeQueueProvider")
  return context
}

// initialJobId: the job whose result the form was initialised from, so mounting does not apply it a second time
export function useAnalyzeJob(
  fileId: string,
  onResult: ResultListener,
  initialJobId?: number
): { job: AnalyzeJob; enqueue: () => void } {
  const { jobs, enqueue, subscribe, getResult } = useAnalyzeQueue()
  const onResultRef = useRef(onResult)
  onResultRef.current = onResult
  const appliedJobIdRef = useRef<number | undefined>(initialJobId)

  useEffect(() => {
    const apply = (analysis: StoredAnalysis) => {
      if (appliedJobIdRef.current === analysis.jobId) return
      appliedJobIdRef.current = analysis.jobId
      onResultRef.current(analysis)
    }
    const unsubscribe = subscribe(fileId, apply)
    const stored = getResult(fileId)
    if (stored) apply(stored)
    return unsubscribe
  }, [fileId, subscribe, getResult])

  const enqueueFile = useCallback(() => enqueue(fileId), [enqueue, fileId])

  return { job: jobs[fileId] ?? IDLE_JOB, enqueue: enqueueFile }
}
