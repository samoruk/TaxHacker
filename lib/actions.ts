import type { DuplicateCheck } from "@/lib/duplicates/match"

export type ActionState<T> = {
  success: boolean
  error?: string | null
  data?: T | null
  duplicates?: DuplicateCheck | null
}
