"use client"

import { CheapestBadge } from "@/components/items/cheapest-badge"
import { Input } from "@/components/ui/input"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { aucklandDay } from "@/lib/duplicates/match"
import {
  filterProducts,
  formatMoney,
  formatUnitPrice,
  ProductSummary,
  productPath,
  StoreSummary,
} from "@/lib/items/aggregate"
import Link from "next/link"
import { useMemo, useState } from "react"

function bestPriceLabel(store: StoreSummary): string {
  return formatUnitPrice(store.lastPrice, store.per, store.currencyCode)
}

export function ItemsTable({ products }: { products: ProductSummary[] }): React.ReactElement {
  const [query, setQuery] = useState("")
  const visible = useMemo(() => filterProducts(products, query), [products, query])

  return (
    <div className="flex flex-col gap-4">
      <Input
        placeholder="Search products..."
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        className="max-w-md"
      />
      <div className="rounded-md border overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Product</TableHead>
              <TableHead className="text-right">Bought</TableHead>
              <TableHead>Last bought</TableHead>
              <TableHead className="text-right">Spent</TableHead>
              <TableHead>Best price</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {visible.map((product) => (
              <TableRow key={product.key}>
                <TableCell className="font-medium">
                  <Link href={productPath(product.key)} className="hover:underline">
                    {product.name}
                  </Link>
                </TableCell>
                <TableCell className="text-right whitespace-nowrap">
                  {product.timesBought}× <span className="text-muted-foreground">/ {product.distinctDays} days</span>
                </TableCell>
                <TableCell className="whitespace-nowrap">
                  {product.lastBought ? aucklandDay(product.lastBought) : ""}
                </TableCell>
                <TableCell className="text-right whitespace-nowrap">
                  {product.spent.map((spend) => (
                    <div key={spend.currencyCode}>{formatMoney(spend.cents, spend.currencyCode)}</div>
                  ))}
                </TableCell>
                <TableCell>
                  {product.bestPrice ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <span>{product.bestPrice.merchant || "Unknown store"}</span>
                      {product.cheapest ? (
                        <CheapestBadge>{bestPriceLabel(product.bestPrice)}</CheapestBadge>
                      ) : (
                        <span className="text-muted-foreground">{bestPriceLabel(product.bestPrice)}</span>
                      )}
                    </div>
                  ) : (
                    <span className="text-muted-foreground">No pack size</span>
                  )}
                </TableCell>
              </TableRow>
            ))}
            {visible.length === 0 && (
              <TableRow>
                <TableCell colSpan={5} className="text-center text-muted-foreground py-8">
                  No products match &quot;{query}&quot;
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
