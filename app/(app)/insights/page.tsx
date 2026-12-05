import { BarList } from "@/components/insights/bar-list"
import { MonthChart } from "@/components/insights/month-chart"
import { PriceChanges } from "@/components/insights/price-changes"
import { RangePicker } from "@/components/insights/range-picker"
import { formatUsd, usageInRange } from "@/lib/ai-usage/summary"
import { getCurrentUser } from "@/lib/auth"
import { BUDGET_SUB_CATEGORIES, budgetByMonth, parseBudget } from "@/lib/budget/budget"
import { foldStores, insightsHref, monthLabel } from "@/lib/insights/format"
import {
  aucklandMonth,
  basketStats,
  inMonthRange,
  monthRange,
  NOT_ITEMISED,
  priceChanges,
  spendByMonth,
  spendByStore,
  spendBySubCategory,
} from "@/lib/insights/spend"
import { formatMoney } from "@/lib/items/aggregate"
import { getAiUsage } from "@/models/ai-usage"
import { getSettings } from "@/models/settings"
import { getSpendTransactions } from "@/models/stats"
import { getProductItemRows } from "@/models/transaction-items"
import { Metadata } from "next"
import Link from "next/link"

export const metadata: Metadata = {
  title: "Insights",
  description: "Where the money goes: spend per month, sub-category and store",
}

const STORE_LIMIT = 10

function Section({ title, children }: { title: string; children: React.ReactNode }): React.ReactElement {
  return (
    <section className="flex flex-col gap-4 rounded-md border p-4">
      <h3 className="text-xl font-semibold tracking-tight">{title}</h3>
      {children}
    </section>
  )
}

function Stat({ label, value, detail }: { label: string; value: string; detail?: string }): React.ReactElement {
  return (
    <div className="flex flex-col gap-1 rounded-md border p-4">
      <span className="text-sm text-muted-foreground">{label}</span>
      <span className="text-2xl font-semibold">{value}</span>
      {detail && <span className="text-xs text-muted-foreground">{detail}</span>}
    </div>
  )
}

function aiCostDetail(calls: number, unpriced: number): string {
  const text = `${calls} AI call${calls === 1 ? "" : "s"}`
  return unpriced ? `${text}, ${unpriced} without a price` : text
}

export default async function InsightsPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>
}): Promise<React.ReactElement> {
  const params = await searchParams
  const user = await getCurrentUser()
  const [settings, transactions, rows, aiUsage] = await Promise.all([
    getSettings(user.id),
    getSpendTransactions(user.id),
    getProductItemRows(user.id),
    getAiUsage(user.id),
  ])
  const currency = settings.default_currency ?? ""

  const allMonths = spendByMonth(transactions, currency).months.map((month) => month.month)
  const range = monthRange(params.from, params.to)
  const scoped = inMonthRange(transactions, range)
  const byMonth = spendByMonth(scoped, currency)
  const basket = basketStats(scoped, currency)
  const spend = byMonth.months.reduce((sum, month) => sum + month.cents, 0)
  const subCategories = spendBySubCategory(scoped, rows, currency)
  const stores = foldStores(spendByStore(scoped, currency), STORE_LIMIT)
  const changes = priceChanges(inMonthRange(rows, range), currency)
  const aiCost = usageInRange(aiUsage, range)
  const budget = parseBudget(settings)
  // a sub-category budget is per month, so its marker only means something when one month is shown
  const subCategoryBudgets = range.from && range.from === range.to ? budget.bySubCategory : {}
  const unspent = BUDGET_SUB_CATEGORIES.flatMap((subCategory) => {
    const cents = subCategoryBudgets[subCategory]
    return cents && !subCategories.some((entry) => entry.subCategory === subCategory) ? [{ subCategory, cents }] : []
  })

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-4 mb-4">
        <h2 className="text-3xl font-bold tracking-tight">Insights</h2>
        {allMonths.length > 0 && <RangePicker key={`${range.from}:${range.to}`} months={allMonths} range={range} />}
      </header>

      <main className="flex flex-col gap-6">
        {!allMonths.length ? (
          <div className="flex flex-col items-center justify-center gap-2 min-h-[400px]">
            <p className="text-muted-foreground">No expenses in {currency || "the default currency"} yet.</p>
          </div>
        ) : !basket.receipts ? (
          <div className="flex flex-col items-center justify-center gap-2 min-h-[400px]">
            <p className="text-muted-foreground">
              No expenses between {monthLabel(range.from ?? allMonths[0])} and{" "}
              {monthLabel(range.to ?? allMonths[allMonths.length - 1])}.
            </p>
            <Link href={insightsHref({ from: null, to: null })} className="text-sm underline">
              Show all months
            </Link>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 xl:grid-cols-5">
              <Stat label="Spend" value={formatMoney(spend, currency)} />
              <Stat label="Receipts" value={String(basket.receipts)} />
              <Stat label="Average basket" value={formatMoney(basket.mean, currency)} />
              <Stat label="Median basket" value={formatMoney(basket.median, currency)} />
              <Stat
                label="AI cost"
                value={formatUsd(aiCost.costMicroUsd)}
                detail={aiCostDetail(aiCost.calls, aiCost.unpriced)}
              />
            </div>

            {byMonth.otherCurrencies.length > 0 && (
              <p className="text-sm text-muted-foreground">
                Not counted above:{" "}
                {byMonth.otherCurrencies.map((other) => formatMoney(other.cents, other.currencyCode)).join(", ")}
              </p>
            )}

            <Section title="Spend per month">
              <MonthChart
                months={budgetByMonth(byMonth.months, budget)}
                currency={currency}
                currentMonth={aucklandMonth(new Date())}
              />
            </Section>

            <div className="grid gap-6 xl:grid-cols-2">
              <Section title="By sub-category">
                <BarList
                  currency={currency}
                  rows={[
                    ...subCategories.map((entry) => ({
                      key: entry.subCategory,
                      label: entry.subCategory,
                      cents: entry.cents,
                      muted: entry.subCategory === NOT_ITEMISED,
                      budget: entry.subCategory === NOT_ITEMISED ? undefined : subCategoryBudgets[entry.subCategory],
                    })),
                    ...unspent.map(({ subCategory, cents }) => ({
                      key: subCategory,
                      label: subCategory,
                      cents: 0,
                      budget: cents,
                    })),
                  ]}
                />
                <p className="text-xs text-muted-foreground">
                  &quot;{NOT_ITEMISED}&quot; is each receipt&apos;s total minus its line items, so the bars add up to
                  the spend above.
                </p>
              </Section>

              <Section title="By store">
                <BarList
                  currency={currency}
                  rows={stores.map((store) => ({
                    key: store.storeKey,
                    label: store.merchant || "Unknown store",
                    detail: `${store.receipts} receipt${store.receipts === 1 ? "" : "s"}`,
                    cents: store.cents,
                  }))}
                />
              </Section>
            </div>

            <Section title="Price changes on repeat buys">
              <PriceChanges data={changes} currency={currency} />
            </Section>
          </>
        )}
      </main>
    </>
  )
}
