"use client"

import { createTransactionAction } from "@/app/(app)/transactions/actions"
import { FormError } from "@/components/forms/error"
import { FormSelectCategory } from "@/components/forms/select-category"
import { FormSelectCurrency } from "@/components/forms/select-currency"
import { FormSelectProject } from "@/components/forms/select-project"
import { FormSelectType } from "@/components/forms/select-type"
import { FormInput, FormTextarea } from "@/components/forms/simple"
import { DuplicateModal } from "@/components/transactions/duplicate-modal"
import { Button } from "@/components/ui/button"
import { withConfirmDuplicate } from "@/lib/duplicates/confirm"
import { Category, Currency, Project } from "@prisma/client"
import { format } from "date-fns"
import { Import, Loader2 } from "lucide-react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { FormEvent, startTransition, useActionState, useEffect, useRef, useState } from "react"

export default function TransactionCreateForm({
  categories,
  projects,
  currencies,
  settings,
}: {
  categories: Category[]
  projects: Project[]
  currencies: Currency[]
  settings: Record<string, string>
}) {
  const router = useRouter()
  const [createState, createAction, isCreating] = useActionState(createTransactionAction, null)
  const snapshotRef = useRef<FormData | null>(null)
  const inFlightRef = useRef(false)
  const [dismissedState, setDismissedState] = useState<typeof createState>(null)
  const duplicates = createState?.duplicates && createState !== dismissedState ? createState.duplicates : null

  useEffect(() => {
    inFlightRef.current = isCreating
  }, [isCreating])

  // manual dispatch, not <form action>: React resets an action form and would wipe the fields behind the modal
  const dispatch = (formData: FormData): boolean => {
    if (inFlightRef.current) return false
    inFlightRef.current = true
    startTransition(() => createAction(formData))
    return true
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const formData = new FormData(event.currentTarget)
    // a refused double submit must not replace the snapshot the pending answer belongs to
    if (dispatch(formData)) snapshotRef.current = formData
  }

  const saveAnyway = () => {
    if (snapshotRef.current) dispatch(withConfirmDuplicate(snapshotRef.current))
  }
  const [formData, setFormData] = useState({
    name: "",
    merchant: "",
    description: "",
    total: 0.0,
    convertedTotal: 0.0,
    currencyCode: settings.default_currency,
    convertedCurrencyCode: settings.default_currency,
    type: settings.default_type,
    categoryCode: settings.default_category,
    projectCode: settings.default_project,
    issuedAt: format(new Date(), "yyyy-MM-dd"),
    note: "",
  })

  useEffect(() => {
    if (createState?.success && createState.data) {
      router.push(`/transactions/${createState.data.id}`)
    }
  }, [createState, router])

  return (
    <>
      <form method="post" onSubmit={handleSubmit} className="space-y-4">
        <FormInput title="Name" name="name" defaultValue={formData.name} />

        <FormInput title="Merchant" name="merchant" defaultValue={formData.merchant} />

        <FormInput title="Description" name="description" defaultValue={formData.description} />

        <div className="flex flex-row gap-4">
          <FormInput title="Total" type="number" step="0.01" name="total" defaultValue={formData.total.toFixed(2)} />

          <FormSelectCurrency
            title="Currency"
            name="currencyCode"
            currencies={currencies}
            placeholder="Select Currency"
            value={formData.currencyCode}
            onValueChange={(value) => {
              setFormData({ ...formData, currencyCode: value })
            }}
          />

          <FormSelectType title="Type" name="type" defaultValue={formData.type} />
        </div>

        {formData.currencyCode !== settings.default_currency ? (
          <div className="flex flex-row gap-4">
            <FormInput
              title={`Converted to ${settings.default_currency}`}
              type="number"
              step="0.01"
              name="convertedTotal"
              defaultValue={formData.convertedTotal.toFixed(2)}
            />
          </div>
        ) : (
          <></>
        )}

        <div className="flex flex-row flex-grow gap-4">
          <FormInput title="Issued At" type="date" name="issuedAt" defaultValue={formData.issuedAt} />
        </div>

        <div className="flex flex-row gap-4">
          <FormSelectCategory
            title="Category"
            categories={categories}
            name="categoryCode"
            defaultValue={formData.categoryCode}
            placeholder="Select Category"
          />

          <FormSelectProject
            title="Project"
            projects={projects}
            name="projectCode"
            defaultValue={formData.projectCode}
            placeholder="Select Project"
          />
        </div>

        <FormTextarea title="Note" name="note" defaultValue={formData.note} />

        <div className="flex justify-between space-x-4 pt-6">
          <Button type="button" variant="outline" className="aspect-square">
            <Link href="/import/csv">
              <Import className="h-4 w-4" />
            </Link>
          </Button>

          <Button type="submit" disabled={isCreating}>
            {isCreating ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Creating...
              </>
            ) : (
              "Create and Add Files"
            )}
          </Button>

          {createState?.error && !createState.duplicates && <FormError>⚠️ {createState.error}</FormError>}
        </div>
      </form>
      <DuplicateModal
        duplicates={duplicates}
        isSaving={isCreating}
        onSaveAnyway={saveAnyway}
        onCancel={() => setDismissedState(createState)}
      />
    </>
  )
}
