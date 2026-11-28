"use client"

import { renameProductAction } from "@/app/(app)/items/actions"
import { FormError } from "@/components/forms/error"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { productPath } from "@/lib/items/aggregate"
import { useRouter } from "next/navigation"
import { useActionState, useEffect } from "react"
import { toast } from "sonner"

export function RenameProductForm({ productKey, name }: { productKey: string; name: string }): React.ReactElement {
  const router = useRouter()
  const [state, action, pending] = useActionState(renameProductAction, null)

  useEffect(() => {
    if (!state?.success || !state.data) return
    const { renamed, merged } = state.data
    toast.success(merged ? `Merged ${renamed} items into the existing product` : `Renamed ${renamed} items`)
    if (state.data.productKey !== productKey) router.replace(productPath(state.data.productKey))
  }, [state, productKey, router])

  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="productKey" value={productKey} />
      <div className="flex flex-wrap gap-2">
        <Input name="productName" defaultValue={name} maxLength={128} required className="max-w-md" />
        <Button type="submit" disabled={pending}>
          {pending ? "Renaming..." : "Rename"}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">
        Renaming to the name of another product merges the two. New receipts can bring an old name back.
      </p>
      {state?.error && <FormError>{state.error}</FormError>}
    </form>
  )
}
