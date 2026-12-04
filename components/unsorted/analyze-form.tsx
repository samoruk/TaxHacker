"use client"

import { useNotification } from "@/app/(app)/context"
import type { AnalysisOutput, UncertainField } from "@/ai/analyze"
import { deleteUnsortedFileAction, saveFileAsTransactionAction } from "@/app/(app)/unsorted/actions"
import { FileWithoutAnalysis } from "@/components/files/preview"
import { FormConvertCurrency } from "@/components/forms/convert-currency"
import { FormError } from "@/components/forms/error"
import { FormSelectCategory } from "@/components/forms/select-category"
import { FormSelectCurrency } from "@/components/forms/select-currency"
import { FormSelectProject } from "@/components/forms/select-project"
import { FormSelectType } from "@/components/forms/select-type"
import { FormInput, FormTextarea } from "@/components/forms/simple"
import { DuplicateModal } from "@/components/transactions/duplicate-modal"
import { ItemsCheck } from "@/components/transactions/items-check"
import { ITEM_TEXT_LIMITS } from "@/forms/transaction-items"
import { withConfirmDuplicate } from "@/lib/duplicates/confirm"
import type { DuplicateCheck } from "@/lib/duplicates/match"
import { majorToCents } from "@/lib/items/reconcile"
import { Button } from "@/components/ui/button"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { AnalyzeJob, StoredAnalysis, useAnalyzeJob, useAnalyzeQueue } from "@/components/unsorted/analyze-queue"
import { Category, Currency, Field, Project } from "@prisma/client"
import { format } from "date-fns"
import { Brain, Loader2, RotateCcw, X } from "lucide-react"
import { ReactNode, startTransition, useActionState, useMemo, useRef, useState } from "react"
import AgentWindow from "../agents/agent-window"

export type AnalyzeFormDefaults = {
  type: string
  currencyCode: string
  categoryCode: string
  projectCode: string
}

type AnalyzedItem = {
  name?: unknown
  subCategory?: unknown
  quantity?: unknown
  unit?: unknown
  total?: unknown
}

function parseItems(json: string): AnalyzedItem[] {
  if (!json) return []
  try {
    const parsed = JSON.parse(json)
    return Array.isArray(parsed) ? parsed : []
  } catch {
    return []
  }
}

// major units straight from the model (not formatCurrency, which divides by 100); non-ISO codes like DOGE make Intl throw
function formatMajorAmount(amount: unknown, currencyCode: string): string {
  const value = typeof amount === "number" ? amount : parseFloat(String(amount ?? ""))
  if (isNaN(value)) return "-"
  if (!currencyCode) return value.toFixed(2)
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency: currencyCode }).format(value)
  } catch {
    return `${value.toFixed(2)} ${currencyCode}`
  }
}

function displayText(value: unknown): string {
  return value === null || value === undefined || value === "" ? "-" : String(value)
}

function isParseableDate(value: unknown): value is string {
  return typeof value === "string" && !isNaN(Date.parse(value))
}

function truncateText(value: unknown, limit: number): string | undefined {
  return typeof value === "string" ? value.slice(0, limit) : undefined
}

// items are read-only here, so anything the save schema would reject is fixed up instead of failing Save
function sanitizeItems(value: unknown): AnalyzedItem[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((item) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return []
    const { name, description, subCategory, unit, productName, ...rest } = item as Record<string, unknown>
    const trimmedName = typeof name === "string" ? name.trim().slice(0, ITEM_TEXT_LIMITS.name) : ""
    if (!trimmedName) return []
    return [
      {
        ...rest,
        name: trimmedName,
        description: truncateText(description, ITEM_TEXT_LIMITS.description),
        subCategory: truncateText(subCategory, ITEM_TEXT_LIMITS.subCategory),
        unit: truncateText(unit, ITEM_TEXT_LIMITS.unit),
        productName: truncateText(productName, ITEM_TEXT_LIMITS.productName),
      },
    ]
  })
}

function isUncertainField(value: unknown): value is UncertainField {
  if (!value || typeof value !== "object") return false
  const flag = value as Record<string, unknown>
  return typeof flag.field === "string" && typeof flag.reason === "string"
}

// shared by stored and live results; fields the user edited while a job was queued keep the user's value
function analysisToFormState(
  analysisOutput: AnalysisOutput,
  editedCodes: Set<string>
): { fields: Record<string, unknown>; flags: UncertainField[] } {
  const { _uncertain_fields: uncertainFields, ...output } = analysisOutput
  const fields = Object.fromEntries(
    Object.entries(output).filter(
      ([code, value]) =>
        value !== null &&
        value !== undefined &&
        value !== "" &&
        !editedCodes.has(code) &&
        // an unparseable date ("unknown") would crash the exchange-rate title; the field stays empty instead
        (code !== "issuedAt" || isParseableDate(value))
    )
  )
  fields["items"] = JSON.stringify(sanitizeItems(output.items))
  const flags = Array.isArray(uncertainFields)
    ? uncertainFields.filter((flag) => isUncertainField(flag) && !editedCodes.has(flag.field))
    : []
  return { fields, flags }
}

export default function AnalyzeForm({
  file,
  categories,
  projects,
  currencies,
  fields,
  defaults,
  storedAnalysis,
}: {
  file: FileWithoutAnalysis
  categories: Category[]
  projects: Project[]
  currencies: Currency[]
  fields: Field[]
  defaults: AnalyzeFormDefaults
  storedAnalysis: AnalysisOutput | null
}): ReactNode {
  const { showNotification } = useNotification()
  const [deleteState, deleteAction, isDeleting] = useActionState(deleteUnsortedFileAction, null)
  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState("")
  const savingRef = useRef(false)
  const [duplicateCheck, setDuplicateCheck] = useState<DuplicateCheck | null>(null)
  const duplicateSnapshotRef = useRef<FormData | null>(null)

  const fieldMap = useMemo(() => {
    return fields.reduce(
      (acc, field) => {
        acc[field.code] = field
        return acc
      },
      {} as Record<string, Field>
    )
  }, [fields])

  const extraFields = useMemo(() => fields.filter((field) => field.isExtra && field.code !== "items"), [fields])
  const initialFormState = useMemo(
    () => ({
      name: file.filename,
      merchant: "",
      description: "",
      type: defaults.type,
      total: 0.0,
      currencyCode: defaults.currencyCode,
      convertedTotal: 0.0,
      convertedCurrencyCode: defaults.currencyCode,
      categoryCode: defaults.categoryCode,
      projectCode: defaults.projectCode,
      issuedAt: "",
      note: "",
      text: "",
      items: "",
      ...extraFields.reduce(
        (acc, field) => {
          acc[field.code] = ""
          return acc
        },
        {} as Record<string, string>
      ),
    }),
    [file.filename, defaults, extraFields]
  )
  const { getLatestResult } = useAnalyzeQueue()
  // set once, from this session's last success (newer than the server prop) else the stored analysis
  const [initialAnalysis] = useState(() => {
    const latest = getLatestResult(file.id)
    const output = latest?.result.output ?? storedAnalysis
    if (!output) return null
    return { ...analysisToFormState(output, new Set()), jobId: latest?.jobId, stored: latest?.result.stored ?? true }
  })
  const [formData, setFormData] = useState(() =>
    initialAnalysis
      ? { ...initialFormState, ...(initialAnalysis.fields as Partial<typeof initialFormState>) }
      : initialFormState
  )
  const [uncertainFields, setUncertainFields] = useState<UncertainField[]>(() => initialAnalysis?.flags ?? [])
  const [hasAnalysis, setHasAnalysis] = useState(initialAnalysis !== null)
  const [resultNotSaved, setResultNotSaved] = useState(initialAnalysis?.stored === false)
  const jobRef = useRef<AnalyzeJob>({ status: "idle" })
  const editedDuringJobRef = useRef<{ jobId?: number; codes: Set<string> }>({ codes: new Set() })
  const items = useMemo(() => parseItems(formData.items), [formData.items])
  const itemTotals = useMemo(() => items.map((item) => majorToCents(item.total)), [items])
  const issuedDate = useMemo(
    () => new Date(isParseableDate(formData.issuedAt) ? formData.issuedAt : Date.now()),
    [formData.issuedAt]
  )

  const updateField = (code: string, value: string | number) => {
    setFormData((prev) => ({ ...prev, [code]: value }))
    dismissUncertain(code)
    const job = jobRef.current
    if (job.jobId !== undefined && (job.status === "queued" || job.status === "running")) {
      if (editedDuringJobRef.current.jobId !== job.jobId) {
        editedDuringJobRef.current = { jobId: job.jobId, codes: new Set() }
      }
      editedDuringJobRef.current.codes.add(code)
    }
  }

  const dismissUncertain = (code: string) => {
    setUncertainFields((prev) =>
      prev.some((flag) => flag.field === code) ? prev.filter((flag) => flag.field !== code) : prev
    )
  }

  const applyAnalysis = ({ jobId, result }: StoredAnalysis) => {
    // a queued form can wait minutes: fields the user typed into after enqueue keep the user's value
    const editedCodes =
      editedDuringJobRef.current.jobId === jobId ? editedDuringJobRef.current.codes : new Set<string>()
    const { fields, flags } = analysisToFormState(result.output, editedCodes)
    setFormData((prev) => ({ ...prev, ...(fields as Partial<typeof prev>) }))
    setUncertainFields(flags)
    setHasAnalysis(true)
    setResultNotSaved(!result.stored)
  }

  const { job: analyzeJob, enqueue: startAnalyze } = useAnalyzeJob(file.id, applyAnalysis, initialAnalysis?.jobId)
  jobRef.current = analyzeJob
  const isAnalyzing = analyzeJob.status === "queued" || analyzeJob.status === "running"

  function dispatchSave(formData: FormData, snapshot: FormData) {
    // a ref, not state: a double click lands before the re-render that disables the button
    if (savingRef.current) return
    savingRef.current = true
    setSaveError("")
    setIsSaving(true)
    startTransition(async () => {
      try {
        const result = await saveFileAsTransactionAction(null, formData)
        if (result.success) {
          setDuplicateCheck(null)
          showNotification({ code: "sidebar.transactions", message: "new" })
          setTimeout(() => showNotification({ code: "sidebar.transactions", message: "" }), 3000)
        } else if (result.duplicates) {
          duplicateSnapshotRef.current = snapshot
          setDuplicateCheck(result.duplicates)
        } else {
          setDuplicateCheck(null)
          setSaveError(result.error ? result.error : "Something went wrong...")
        }
      } finally {
        savingRef.current = false
        setIsSaving(false)
      }
    })
  }

  function saveAsTransaction(formData: FormData) {
    dispatchSave(formData, formData)
  }

  function saveAnyway() {
    const snapshot = duplicateSnapshotRef.current
    if (snapshot) dispatchSave(withConfirmDuplicate(snapshot), snapshot)
  }

  function cancelDuplicate() {
    duplicateSnapshotRef.current = null
    setDuplicateCheck(null)
  }

  return (
    <>
      <Button className="w-full mb-6 py-6 text-lg" onClick={startAnalyze} disabled={isAnalyzing}>
        {isAnalyzing ? (
          <>
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            <span>{analyzeJob.status === "queued" ? "Queued…" : "Analyzing…"}</span>
          </>
        ) : analyzeJob.status === "failed" ? (
          <>
            <RotateCcw className="mr-2 h-4 w-4" />
            <span>Retry analysis</span>
          </>
        ) : (
          <>
            <Brain className="mr-2 h-4 w-4" />
            <span>{hasAnalysis ? "Re-analyze with AI" : "Analyze with AI"}</span>
          </>
        )}
      </Button>

      {analyzeJob.status === "failed" && analyzeJob.error && <FormError>⚠️ {analyzeJob.error}</FormError>}
      {resultNotSaved && <FormError>⚠️ Result not saved — it will be lost when you leave the page</FormError>}

      <form className="space-y-4" action={saveAsTransaction}>
        <input type="hidden" name="fileId" value={file.id} />
        <input type="hidden" name="items" value={formData.items} />
        <FormInput
          title={fieldMap.name.name}
          name="name"
          value={formData.name}
          onChange={(e) => updateField("name", e.target.value)}
          required={true}
        />

        <FormInput
          title={fieldMap.merchant.name}
          name="merchant"
          value={formData.merchant}
          onChange={(e) => updateField("merchant", e.target.value)}
          hideIfEmpty={!fieldMap.merchant.isVisibleInAnalysis}
        />

        <FormInput
          title={fieldMap.description.name}
          name="description"
          value={formData.description}
          onChange={(e) => updateField("description", e.target.value)}
          hideIfEmpty={!fieldMap.description.isVisibleInAnalysis}
        />

        <div className="flex flex-wrap gap-4">
          <FormInput
            title={fieldMap.total.name}
            name="total"
            type="number"
            step="0.01"
            value={formData.total || ""}
            onChange={(e) => {
              const newValue = parseFloat(e.target.value || "0")
              if (!isNaN(newValue)) updateField("total", newValue)
            }}
            className="w-32"
            required={true}
          />

          <FormSelectCurrency
            title={fieldMap.currencyCode.name}
            currencies={currencies}
            name="currencyCode"
            value={formData.currencyCode}
            onValueChange={(value) => updateField("currencyCode", value)}
            hideIfEmpty={!fieldMap.currencyCode.isVisibleInAnalysis}
          />

          <FormSelectType
            title={fieldMap.type.name}
            name="type"
            value={formData.type}
            onValueChange={(value) => updateField("type", value)}
            hideIfEmpty={!fieldMap.type.isVisibleInAnalysis}
          />
        </div>

        {formData.total != 0 && formData.currencyCode && formData.currencyCode !== defaults.currencyCode && (
          <AgentWindow title={`Exchange rate on ${format(issuedDate, "LLLL dd, yyyy")}`}>
            <FormConvertCurrency
              originalTotal={formData.total}
              originalCurrencyCode={formData.currencyCode}
              targetCurrencyCode={defaults.currencyCode}
              date={issuedDate}
              onChange={(value) => setFormData((prev) => ({ ...prev, convertedTotal: value }))}
            />
            <input type="hidden" name="convertedCurrencyCode" value={defaults.currencyCode} />
          </AgentWindow>
        )}

        <div className="flex flex-row gap-4">
          <FormInput
            title={fieldMap.issuedAt.name}
            type="date"
            name="issuedAt"
            value={formData.issuedAt}
            onChange={(e) => updateField("issuedAt", e.target.value)}
            hideIfEmpty={!fieldMap.issuedAt.isVisibleInAnalysis}
          />
        </div>

        <div className="flex flex-row gap-4">
          <FormSelectCategory
            title={fieldMap.categoryCode.name}
            categories={categories}
            name="categoryCode"
            value={formData.categoryCode}
            onValueChange={(value) => updateField("categoryCode", value)}
            placeholder="Select Category"
            hideIfEmpty={!fieldMap.categoryCode.isVisibleInAnalysis}
          />

          {projects.length > 0 && (
            <FormSelectProject
              title={fieldMap.projectCode.name}
              projects={projects}
              name="projectCode"
              value={formData.projectCode}
              onValueChange={(value) => updateField("projectCode", value)}
              placeholder="Select Project"
              hideIfEmpty={!fieldMap.projectCode.isVisibleInAnalysis}
            />
          )}
        </div>

        <FormInput
          title={fieldMap.note.name}
          name="note"
          value={formData.note}
          onChange={(e) => updateField("note", e.target.value)}
          hideIfEmpty={!fieldMap.note.isVisibleInAnalysis}
        />

        {extraFields.map((field) => (
          <FormInput
            key={field.code}
            type="text"
            title={field.name}
            name={field.code}
            value={formData[field.code as keyof typeof formData]}
            onChange={(e) => updateField(field.code, e.target.value)}
            hideIfEmpty={!field.isVisibleInAnalysis}
          />
        ))}

        <div className="hidden">
          <FormTextarea
            title={fieldMap.text.name}
            name="text"
            value={formData.text}
            onChange={(e) => updateField("text", e.target.value)}
            hideIfEmpty={!fieldMap.text.isVisibleInAnalysis}
          />
        </div>

        {items.length > 0 && (
          <div className="flex flex-col gap-1">
            <span className="text-sm font-medium">{fieldMap.items?.name ?? "Items"}</span>
            <ItemsCheck
              totalCents={majorToCents(formData.total)}
              itemTotals={itemTotals}
              currencyCode={formData.currencyCode}
            />
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Item</TableHead>
                  <TableHead>Sub-category</TableHead>
                  <TableHead className="text-right">Quantity</TableHead>
                  <TableHead>Unit</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {items.map((item, index) => (
                  <TableRow key={index}>
                    <TableCell>{displayText(item.name)}</TableCell>
                    <TableCell>{displayText(item.subCategory)}</TableCell>
                    <TableCell className="text-right">{displayText(item.quantity)}</TableCell>
                    <TableCell>{displayText(item.unit)}</TableCell>
                    <TableCell className="text-right">{formatMajorAmount(item.total, formData.currencyCode)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}

        {uncertainFields.length > 0 && (
          <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm dark:border-amber-700 dark:bg-amber-950">
            <div className="mb-1 font-medium">AI is unsure:</div>
            <ul className="space-y-1">
              {uncertainFields.map((flag, index) => (
                <li key={`${flag.field}-${index}`} className="flex items-center justify-between gap-2">
                  <span>
                    <span className="font-medium">{fieldMap[flag.field]?.name ?? flag.field}</span> — {flag.reason}
                  </span>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 shrink-0"
                    onClick={() => dismissUncertain(flag.field)}
                    title="Accept as is"
                    aria-label={`Dismiss: ${fieldMap[flag.field]?.name ?? flag.field}`}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex justify-end space-x-4 pt-6">
          <Button
            type="button"
            onClick={() => startTransition(() => deleteAction(file.id))}
            variant="outline"
            disabled={isDeleting}
          >
            {isDeleting ? "⏳ Deleting..." : "Delete"}
          </Button>

          <Button type="submit" disabled={isSaving}>
            {isSaving ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Saving...
              </>
            ) : (
              "Save as Transaction"
            )}
          </Button>

          {deleteState?.error && <FormError>⚠️ {deleteState.error}</FormError>}
          {saveError && <FormError>⚠️ {saveError}</FormError>}
        </div>
      </form>
      <DuplicateModal
        duplicates={duplicateCheck}
        isSaving={isSaving}
        onSaveAnyway={saveAnyway}
        onCancel={cancelDuplicate}
      />
    </>
  )
}
