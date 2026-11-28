import { CheapestBadge } from "@/components/items/cheapest-badge"
import { RenameProductForm } from "@/components/items/rename-product-form"
import { Card } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { getCurrentUser } from "@/lib/auth"
import { aucklandDay } from "@/lib/duplicates/match"
import {
  aggregateProducts,
  formatMoney,
  formatUnitPrice,
  productHistory,
  resolveProductKey,
  StoreSummary,
} from "@/lib/items/aggregate"
import { getProductItemRows } from "@/models/transaction-items"
import { ArrowLeft } from "lucide-react"
import { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"

export const metadata: Metadata = {
  title: "Product",
  description: "Purchase history and prices per store",
}

function isSameStore(a: StoreSummary, b: StoreSummary | null): boolean {
  return !!b && a.storeKey === b.storeKey && a.currencyCode === b.currencyCode && a.per === b.per
}

function formatQuantity(quantity: number | null, unit: string | null): string {
  if (typeof quantity !== "number") return ""
  return unit ? `${quantity} ${unit}` : String(quantity)
}

export default async function ProductPage({
  params,
}: {
  params: Promise<{ productKey: string }>
}): Promise<React.ReactElement> {
  const { productKey: param } = await params
  const user = await getCurrentUser()
  const rows = await getProductItemRows(user.id)
  const products = aggregateProducts(rows)
  const key = resolveProductKey(
    param,
    products.map((product) => product.key)
  )
  const product = key ? products.find((candidate) => candidate.key === key) : undefined
  if (!key || !product) notFound()

  const history = productHistory(rows, key)

  return (
    <div className="flex flex-col gap-6 max-w-6xl">
      <header className="flex flex-col gap-2">
        <Link href="/items" className="flex items-center gap-1 text-sm text-muted-foreground hover:underline">
          <ArrowLeft className="h-4 w-4" /> Items
        </Link>
        <h2 className="text-3xl font-bold tracking-tight">{product.name}</h2>
        <p className="text-muted-foreground">
          Bought {product.timesBought}× on {product.distinctDays} days
          {product.lastBought && `, last on ${aucklandDay(product.lastBought)}`}; spent{" "}
          {product.spent.map((spend) => formatMoney(spend.cents, spend.currencyCode)).join(" + ")}
        </p>
      </header>

      <Card className="p-5">
        <h3 className="text-lg font-semibold mb-3">Rename</h3>
        <RenameProductForm productKey={product.key} name={product.name} />
      </Card>

      <section className="flex flex-col gap-3">
        <h3 className="text-lg font-semibold">Stores</h3>
        <div className="rounded-md border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Store</TableHead>
                <TableHead className="text-right">Purchases</TableHead>
                <TableHead className="text-right">Last per unit</TableHead>
                <TableHead className="text-right">Lowest</TableHead>
                <TableHead className="text-right">Average</TableHead>
                <TableHead className="text-right">Last pack price</TableHead>
                <TableHead>Last bought</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {product.stores.map((store) => (
                <TableRow key={`${store.storeKey}|${store.currencyCode}|${store.per}`}>
                  <TableCell className="font-medium">{store.merchant || "Unknown store"}</TableCell>
                  <TableCell className="text-right">{store.purchases}</TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {isSameStore(store, product.cheapest) ? (
                      <CheapestBadge>{formatUnitPrice(store.lastPrice, store.per, store.currencyCode)}</CheapestBadge>
                    ) : (
                      formatUnitPrice(store.lastPrice, store.per, store.currencyCode) || (
                        <span className="text-muted-foreground">No pack size</span>
                      )
                    )}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {formatUnitPrice(store.minPrice, store.per, store.currencyCode)}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {formatUnitPrice(store.avgPrice, store.per, store.currencyCode)}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {formatMoney(store.lastPackPrice, store.currencyCode)}
                    {store.lastPack && <span className="text-muted-foreground"> / {store.lastPack}</span>}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {store.lastBought ? aucklandDay(store.lastBought) : ""}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <h3 className="text-lg font-semibold">Purchase history</h3>
        <div className="rounded-md border overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Store</TableHead>
                <TableHead>Item</TableHead>
                <TableHead>Pack</TableHead>
                <TableHead className="text-right">Qty</TableHead>
                <TableHead className="text-right">Price</TableHead>
                <TableHead className="text-right">Per unit</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {history.map(({ row, pack, price }) => (
                <TableRow key={row.id}>
                  <TableCell className="whitespace-nowrap">
                    <Link href={`/transactions/${row.transactionId}`} className="hover:underline">
                      {row.issuedAt ? aucklandDay(row.issuedAt) : "No date"}
                    </Link>
                  </TableCell>
                  <TableCell>{row.merchant || "Unknown store"}</TableCell>
                  <TableCell className="text-muted-foreground">{row.name}</TableCell>
                  <TableCell className="whitespace-nowrap">{pack ?? ""}</TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {formatQuantity(row.quantity, row.unit)}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {formatMoney(row.total, row.currencyCode)}
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap">
                    {price ? formatUnitPrice(price.cents, price.per, row.currencyCode) : ""}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>
    </div>
  )
}
