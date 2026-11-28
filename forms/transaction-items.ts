import { PACK_UNITS } from "@/lib/items/parse"
import { z } from "zod"

// shared with the Unsorted form, which trims model-extracted items to these limits before Save
export const ITEM_TEXT_LIMITS = { name: 128, description: 256, subCategory: 128, unit: 50, productName: 128 } as const

export const transactionItemFormSchema = z.object({
  name: z.string().min(1, "Item name is required").max(ITEM_TEXT_LIMITS.name),
  description: z.string().max(ITEM_TEXT_LIMITS.description).optional(),
  subCategory: z.string().max(ITEM_TEXT_LIMITS.subCategory).optional(),
  quantity: z
    //.string()
    .number()
    .transform((val) => {
      //const num = parseFloat(val)
      if (isNaN(val)) {
        throw new z.ZodError([{ message: "Invalid quantity", path: ["quantity"], code: z.ZodIssueCode.custom }])
      }
      return val
    })
    .default(1)
    .optional(),
  unit: z.string().max(ITEM_TEXT_LIMITS.unit).optional(),
  unitPrice: z
    .union([z.number(), z.string()])
    .transform((val) => {
      const num = typeof val === "number" ? val : parseFloat(val)
      if (isNaN(num)) {
        throw new z.ZodError([{ message: "Invalid unit price", path: ["unitPrice"], code: z.ZodIssueCode.custom }])
      }
      return Math.round(num * 100) // convert to cents
    })
    .optional(),
  productName: z.string().max(ITEM_TEXT_LIMITS.productName).nullable().optional(),
  // a bad model pack value becomes null instead of failing Save; enrichItem then falls back to the parser
  packSize: z.number().nullable().optional().catch(null),
  packUnit: z.enum(PACK_UNITS).nullable().optional().catch(null),
  total: z
  .number()
    //.string()
    .transform((val) => {
      //const num = parseFloat(val)
      if (isNaN(val)) {
        throw new z.ZodError([{ message: "Invalid total", path: ["total"], code: z.ZodIssueCode.custom }])
      }
      return Math.round(val * 100) // convert to cents
    })
    .optional(),
})

export type TransactionItemFormValues = z.infer<typeof transactionItemFormSchema>