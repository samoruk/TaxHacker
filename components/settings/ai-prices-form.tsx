"use client"

import type { ModelPrice } from "@/ai/pricing"
import { saveAiPricesAction } from "@/app/(app)/settings/actions"
import { FormError } from "@/components/forms/error"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { PRICE_FIELDS, PriceField, priceFieldName } from "@/lib/ai-usage/price-form"
import { CircleCheckBig } from "lucide-react"
import { useActionState } from "react"

export type PriceFormRow = { model: string; builtIn: ModelPrice | null; override: ModelPrice | null }

const FIELD_LABELS: Record<PriceField, string> = {
  input: "Input",
  output: "Output",
  cacheRead: "Cache read",
  cacheWrite: "Cache write",
}

export function AiPricesForm({ rows }: { rows: PriceFormRow[] }): React.ReactElement {
  const [state, action, pending] = useActionState(saveAiPricesAction, null)

  return (
    <section className="flex flex-col gap-4 rounded-md border p-4">
      <div className="flex flex-col gap-1">
        <h3 className="text-xl font-semibold tracking-tight">Model prices</h3>
        <p className="text-sm text-muted-foreground">
          US$ per million tokens. Leave a row blank to use the built-in price; a blank cache price uses the input price.
          A change applies to calls from now on, not to the ones already recorded.
        </p>
      </div>

      <form action={action} className="flex flex-col gap-4">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Model</th>
                {PRICE_FIELDS.map((field) => (
                  <th key={field} className="py-2 pr-3 font-medium">
                    {FIELD_LABELS[field]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.model} className="border-t">
                  <td className="py-2 pr-3 font-mono text-xs">
                    {row.model}
                    {!row.builtIn && !row.override && (
                      <span className="block font-sans text-muted-foreground">no price set</span>
                    )}
                  </td>
                  {PRICE_FIELDS.map((field) => (
                    <td key={field} className="py-2 pr-3">
                      <Input
                        name={priceFieldName(row.model, field)}
                        aria-label={`${row.model} ${FIELD_LABELS[field]}`}
                        inputMode="decimal"
                        autoComplete="off"
                        className="w-24 tabular-nums"
                        defaultValue={row.override ? String(row.override[field]) : ""}
                        placeholder={row.builtIn ? String(row.builtIn[field]) : ""}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex flex-row items-center gap-4">
          <Button type="submit" disabled={pending}>
            {pending ? "Saving..." : "Save prices"}
          </Button>
          {state?.success && (
            <p className="text-green-500 flex flex-row items-center gap-2">
              <CircleCheckBig />
              Saved!
            </p>
          )}
        </div>

        {state?.error && <FormError>{state.error}</FormError>}
      </form>
    </section>
  )
}
