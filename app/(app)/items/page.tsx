import { ItemsTable } from "@/components/items/items-table"
import { MergeSuggestions } from "@/components/items/merge-suggestions"
import { RepeatBuys } from "@/components/items/repeat-buys"
import { getCurrentUser } from "@/lib/auth"
import { aggregateProducts, sortProductsBySpend } from "@/lib/items/aggregate"
import {
  combineSuggestions,
  formatAIRun,
  MERGE_AI_SUGGESTIONS_SETTING,
  parseAISuggestions,
} from "@/lib/items/ai-groups"
import { planRepeatBuys } from "@/lib/items/repeat"
import { describeSuggestions, MERGE_DISMISSED_SETTING, parseDismissed, suggestMerges } from "@/lib/items/similar"
import { getSettings } from "@/models/settings"
import { getProductItemRows } from "@/models/transaction-items"
import { Metadata } from "next"

export const metadata: Metadata = {
  title: "Items",
  description: "Prices of the products you buy, per store",
}

export default async function ItemsPage(): Promise<React.ReactElement> {
  const user = await getCurrentUser()
  const rows = await getProductItemRows(user.id)
  const settings = await getSettings(user.id)
  const products = sortProductsBySpend(aggregateProducts(rows), settings.default_currency ?? "")
  const repeatPlan = planRepeatBuys(rows, products, new Date())
  const dismissed = parseDismissed(settings[MERGE_DISMISSED_SETTING])
  const aiRun = parseAISuggestions(settings[MERGE_AI_SUGGESTIONS_SETTING])
  const mergeSuggestions = describeSuggestions(
    products,
    combineSuggestions(suggestMerges(products, dismissed), aiRun?.pairs ?? [], dismissed)
  )

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-2 mb-8">
        <h2 className="flex flex-row gap-3 md:gap-5">
          <span className="text-3xl font-bold tracking-tight">Items</span>
          <span className="text-3xl tracking-tight opacity-20">{products.length}</span>
        </h2>
      </header>

      <main>
        <RepeatBuys plan={repeatPlan} />
        <MergeSuggestions
          suggestions={mergeSuggestions}
          aiRunLabel={aiRun ? formatAIRun(aiRun) : null}
          canAskAI={products.length >= 2}
        />
        {products.length > 0 ? (
          <ItemsTable products={products} />
        ) : (
          <div className="flex flex-col items-center justify-center gap-2 h-full min-h-[400px]">
            <p className="text-muted-foreground">
              No line items yet. Save receipts with line items, or run &quot;Rebuild item data&quot; in Settings →
              Backups.
            </p>
          </div>
        )}
      </main>
    </>
  )
}
