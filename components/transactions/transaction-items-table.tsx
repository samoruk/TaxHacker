import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { TransactionItemFormValues } from "@/forms/transaction-items"
import { formatPack, pricePerBaseUnit } from "@/lib/items/parse"
import {  formatCurrency } from "@/lib/utils"
import { useState } from "react"


// both the transactionitems relation and extra.items store money in cents, like Transaction.total
type TransactionItems2Props = { items?: TransactionItemFormValues[]; currencyCode?: string | null }

// Intl throws RangeError on an empty or non-ISO code (e.g. the seeded DOGE), so fall back to number plus literal code
export function formatItemAmount(cents: number, currencyCode?: string | null): string {
  const amount = (cents / 100).toFixed(2)
  if (!currencyCode) return amount
  try {
    return formatCurrency(cents, currencyCode)
  } catch {
    return `${amount} ${currencyCode}`
  }
}

function formatPerUnit(item: TransactionItemFormValues, currencyCode?: string | null): string {
  const price = pricePerBaseUnit({
    total: item.total,
    quantity: item.quantity,
    packSize: item.packSize,
    packUnit: item.packUnit,
  })
  return price ? `${formatItemAmount(price.cents, currencyCode)} / ${price.per}` : "-"
}

export const TransactionItems2 =({ items, currencyCode }: TransactionItems2Props) => {
  const [showAddItem, setShowAddItem] = useState(false)

  return (
    <Card className="mt-4">
      <CardHeader className="flex flex-row items-center justify-between">
        {/* <CardTitle>Items</CardTitle> */}
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setShowAddItem(showAddItem =>!showAddItem)}
          className="flex items-center gap-1"
        >
          {/* <PlusIcon className="h-4 w-4" />  */}
          Show Items
        </Button>
      </CardHeader>
      <CardContent>
        
          
        {showAddItem && items && items.length > 0 ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Item</TableHead>
                <TableHead>Sub-category</TableHead>
                <TableHead>Quantity</TableHead>
                <TableHead>Unit</TableHead>
                <TableHead>Unit Price</TableHead>
                <TableHead>Total</TableHead>
                <TableHead>Pack</TableHead>
                <TableHead>Price per unit</TableHead>
                <TableHead className="w-8"></TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items?.map((field, index) => (
                <TableRow key={field.name}>
                  <TableCell>
                    <div>
                      <div>{field.name}</div>
                      {field.productName && field.productName !== field.name && (
                        <div className="text-xs text-gray-500">{field.productName}</div>
                      )}
                      {field.description && (
                        <div className="text-xs text-gray-500">{field.description}</div>
                      )}
                    </div>
                  </TableCell>
                  <TableCell>{field.subCategory || "-"}</TableCell>
                  <TableCell>{field.quantity}</TableCell>
                  <TableCell>{field.unit || "-"}</TableCell>
                  <TableCell>
                    {field.unitPrice !== undefined
                      ? formatItemAmount(field.unitPrice, currencyCode)
                      : "-"}
                  </TableCell>
                  <TableCell>
                    {field.total !== undefined
                      ? formatItemAmount(field.total, currencyCode)
                      : "-"}
                  </TableCell>
                  <TableCell>{formatPack(field.packSize, field.packUnit) ?? "-"}</TableCell>
                  <TableCell>{formatPerUnit(field, currencyCode)}</TableCell>

                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : null}

        {/* {showAddItem && <ItemForm onSubmit={handleAddItem} onCancel={() => setShowAddItem(false)} currencyCode={currencyCode} />} */}
        
      </CardContent>
      
    </Card>
  )
}
