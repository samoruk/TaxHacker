"use client"

import { bulkUpdateTransactionsAction } from "@/app/(app)/transactions/actions"
import { FormSelectCategory } from "@/components/forms/select-category"
import { FormSelectProject } from "@/components/forms/select-project"
import { FormInput, FormSelect } from "@/components/forms/simple"
import { FormSelectType } from "@/components/forms/select-type"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { BulkEditForm, buildBulkPatch, bulkPatchSchema, bulkUpdateSummary } from "@/lib/transactions/bulk-patch"
import { Category, Project } from "@prisma/client"
import { RefObject, useState, useTransition } from "react"
import { toast } from "sonner"

const EMPTY_FORM: BulkEditForm = {
  dateMode: "leave",
  date: "",
  days: "",
  month: "",
  categoryCode: "",
  projectCode: "",
  merchant: "",
  type: "",
}

const DATE_MODES = [
  { code: "leave", name: "Leave unchanged" },
  { code: "set", name: "Set to a date" },
  { code: "shift", name: "Shift by days" },
  { code: "move", name: "Move to a month, keep the day" },
]

const LEAVE = "Leave unchanged"

export function BulkEditDialog({
  open,
  onOpenChange,
  selectedIds,
  categories,
  projects,
  onComplete,
  returnFocusRef,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  selectedIds: string[]
  categories: Category[]
  projects: Project[]
  onComplete?: () => void
  returnFocusRef?: RefObject<HTMLElement | null>
}): React.ReactElement {
  const [form, setForm] = useState<BulkEditForm>(EMPTY_FORM)
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  const update = (changes: Partial<BulkEditForm>) => setForm((current) => ({ ...current, ...changes }))

  const close = () => {
    setForm(EMPTY_FORM)
    setError(null)
    onOpenChange(false)
  }

  // Escape, outside click and the X all land here; none may close the dialog while the write runs
  const handleOpenChange = (next: boolean) => {
    if (next) onOpenChange(true)
    else if (!isPending) close()
  }

  const handleSubmit = () => {
    const patch = buildBulkPatch(form)
    const validated = bulkPatchSchema.safeParse(patch)
    if (!validated.success) {
      setError(validated.error.issues.map((issue) => issue.message).join("; "))
      return
    }
    setError(null)

    startTransition(async () => {
      const result = await bulkUpdateTransactionsAction(selectedIds, validated.data)
      if (!result.success || !result.data) {
        setError(result.error || "Failed to update transactions")
        return
      }
      toast.success(bulkUpdateSummary(result.data))
      close()
      onComplete?.()
    })
  }

  const count = selectedIds.length

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        className="max-w-lg"
        onCloseAutoFocus={(event) => {
          // the menu item that opened the dialog is gone by now, so focus goes back to the menu trigger
          if (!returnFocusRef?.current) return
          event.preventDefault()
          returnFocusRef.current.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>Edit {count} transactions</DialogTitle>
          <DialogDescription>Only the fields you change are written; everything else stays as it is.</DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4">
          <FormSelect
            title="Date"
            items={DATE_MODES}
            value={form.dateMode}
            onValueChange={(value) => update({ dateMode: value as BulkEditForm["dateMode"] })}
          />
          {form.dateMode === "set" && (
            <FormInput
              title="New date"
              type="date"
              value={form.date}
              onChange={(e) => update({ date: e.target.value })}
            />
          )}
          {form.dateMode === "shift" && (
            <FormInput
              title="Days (negative moves earlier)"
              type="number"
              step={1}
              value={form.days}
              onChange={(e) => update({ days: e.target.value })}
            />
          )}
          {form.dateMode === "move" && (
            <FormInput
              title="Year and month"
              type="month"
              placeholder="YYYY-MM"
              value={form.month}
              onChange={(e) => update({ month: e.target.value })}
            />
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormSelectCategory
              title="Category"
              categories={categories}
              value={form.categoryCode}
              onValueChange={(value) => update({ categoryCode: value })}
              placeholder={LEAVE}
              emptyValue={LEAVE}
            />
            <FormSelectProject
              title="Project"
              projects={projects}
              value={form.projectCode}
              onValueChange={(value) => update({ projectCode: value })}
              placeholder={LEAVE}
              emptyValue={LEAVE}
            />
            <FormInput
              title="Merchant"
              placeholder={LEAVE}
              value={form.merchant}
              onChange={(e) => update({ merchant: e.target.value })}
            />
            <FormSelectType
              title="Type"
              value={form.type}
              onValueChange={(value) => update({ type: value })}
              placeholder={LEAVE}
              emptyValue={LEAVE}
            />
          </div>

          {error && <p className="text-sm text-red-500">{error}</p>}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={close} disabled={isPending}>
            Cancel
          </Button>
          <Button type="button" onClick={handleSubmit} disabled={isPending}>
            {isPending ? "Updating…" : `Update ${count} transaction${count === 1 ? "" : "s"}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
