export const CONFIRM_DUPLICATE_FIELD = "confirmDuplicate"
export const DUPLICATE_FOUND = "DUPLICATE_FOUND"

export function splitConfirmDuplicate(formData: FormData): {
  confirmed: boolean
  entries: Record<string, FormDataEntryValue>
} {
  const entries = Object.fromEntries(
    [...formData.entries()].filter(([key]) => key !== CONFIRM_DUPLICATE_FIELD)
  ) as Record<string, FormDataEntryValue>
  return { confirmed: formData.get(CONFIRM_DUPLICATE_FIELD) === "true", entries }
}

// a copy, so the snapshot kept for the modal stays exactly what was first submitted
export function withConfirmDuplicate(snapshot: FormData): FormData {
  const copy = new FormData()
  for (const [key, value] of snapshot.entries()) {
    if (key !== CONFIRM_DUPLICATE_FIELD) copy.append(key, value)
  }
  copy.set(CONFIRM_DUPLICATE_FIELD, "true")
  return copy
}
