"use client"

import { saveBudgetAction } from "@/app/(app)/settings/actions"
import { FormError } from "@/components/forms/error"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Budget,
  BUDGET_MONTHLY_FIELD,
  BUDGET_SUB_CATEGORIES,
  budgetFieldName,
  centsToAmountInput,
} from "@/lib/budget/budget"
import { cn } from "@/lib/utils"
import { CircleCheckBig } from "lucide-react"
import { useActionState } from "react"

function AmountField({
  name,
  label,
  defaultValue,
  error,
  className,
}: {
  name: string
  label: string
  defaultValue: string
  error?: string
  className?: string
}): React.ReactElement {
  const errorId = `${name}-error`
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label htmlFor={name} className="capitalize">
        {label}
      </Label>
      <Input
        id={name}
        name={name}
        inputMode="decimal"
        autoComplete="off"
        className={cn("tabular-nums", error && "border-red-500")}
        defaultValue={defaultValue}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
      />
      {error && (
        <p id={errorId} className="text-sm text-red-500">
          {error}
        </p>
      )}
    </div>
  )
}

export function BudgetForm({ budget, currency }: { budget: Budget; currency: string }): React.ReactElement {
  const [state, action, pending] = useActionState(saveBudgetAction, null)
  const errors = state?.data?.errors ?? {}
  const typed = state?.data?.values

  const valueOf = (name: string, cents: number | null | undefined): string => typed?.[name] ?? centsToAmountInput(cents)

  return (
    <form action={action} className="flex flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h3 className="text-xl font-semibold tracking-tight">Grocery budget</h3>
        <p className="text-sm text-muted-foreground">
          Amounts per calendar month in {currency || "your default currency"}. Leave a field blank for no budget.
        </p>
      </div>

      <AmountField
        name={BUDGET_MONTHLY_FIELD}
        label={`Monthly budget${currency ? ` (${currency})` : ""}`}
        defaultValue={valueOf(BUDGET_MONTHLY_FIELD, budget.monthly)}
        error={errors[BUDGET_MONTHLY_FIELD]}
        className="max-w-xs"
      />

      <fieldset className="flex flex-col gap-3">
        <legend className="mb-3 text-sm font-medium">Per sub-category (optional)</legend>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {BUDGET_SUB_CATEGORIES.map((subCategory) => {
            const name = budgetFieldName(subCategory)
            return (
              <AmountField
                key={subCategory}
                name={name}
                label={subCategory}
                defaultValue={valueOf(name, budget.bySubCategory[subCategory])}
                error={errors[name]}
              />
            )
          })}
        </div>
      </fieldset>

      <div className="flex flex-row items-center gap-4">
        <Button type="submit" disabled={pending}>
          {pending ? "Saving..." : "Save budget"}
        </Button>
        {state?.success && (
          <p className="text-green-500 flex flex-row items-center gap-2">
            <CircleCheckBig />
            Saved!
          </p>
        )}
      </div>

      {state?.error && <FormError className="mt-0">{state.error}</FormError>}
    </form>
  )
}
