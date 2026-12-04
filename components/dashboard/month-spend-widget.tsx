import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { formatChange, monthComparison, monthLabel } from "@/lib/insights/format"
import { spendByMonth } from "@/lib/insights/spend"
import { formatMoney } from "@/lib/items/aggregate"
import { getSpendTransactions } from "@/models/stats"
import Link from "next/link"

function receipts(count: number): string {
  return `${count} receipt${count === 1 ? "" : "s"}`
}

export async function MonthSpendWidget({
  userId,
  currency,
}: {
  userId: string
  currency: string
}): Promise<React.ReactElement> {
  const { months } = spendByMonth(await getSpendTransactions(userId), currency)
  const { current, previous, changePct } = monthComparison(months, new Date())

  return (
    <Card className="w-full h-full sm:max-w-xs">
      <CardHeader className="pb-2">
        <CardTitle>
          <Link href="/insights">{monthLabel(current.month)} so far &rarr;</Link>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-1">
        <span className="text-3xl font-semibold">{formatMoney(current.cents, currency)}</span>
        <span className="text-sm text-muted-foreground">{receipts(current.receipts)}</span>
        <span className="mt-2 text-sm text-muted-foreground">
          {monthLabel(previous.month, false)}: {formatMoney(previous.cents, currency)}, {receipts(previous.receipts)}
          {changePct !== null && <span className="font-medium text-foreground"> ({formatChange(changePct)})</span>}
        </span>
      </CardContent>
    </Card>
  )
}
