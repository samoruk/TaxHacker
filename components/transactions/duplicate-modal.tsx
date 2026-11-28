"use client"

import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { DuplicateCheck, DuplicateSummary } from "@/lib/duplicates/match"
import { AlertTriangle, ExternalLink, Loader2 } from "lucide-react"
import Link from "next/link"

// non-ISO codes like DOGE make Intl throw
function formatTotal(total: number | null, currencyCode: string | null): string {
  if (total === null) return "-"
  if (!currencyCode) return (total / 100).toFixed(2)
  try {
    return new Intl.NumberFormat("en-NZ", { style: "currency", currency: currencyCode }).format(total / 100)
  } catch {
    return `${(total / 100).toFixed(2)} ${currencyCode}`
  }
}

function SummaryRows({ summary }: { summary: DuplicateSummary }): React.ReactElement {
  const rows = [
    ["Merchant", summary.merchant ?? "Unknown"],
    ["Date", summary.issuedAt ?? "-"],
    ["Total", formatTotal(summary.total, summary.currencyCode)],
    ["Items", String(summary.itemsCount)],
  ]
  return (
    <dl className="space-y-2 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-4 border-b pb-1 last:border-b-0">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="font-medium text-right truncate">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

export function DuplicateModal({
  duplicates,
  isSaving,
  onSaveAnyway,
  onCancel,
}: {
  duplicates: DuplicateCheck | null
  isSaving: boolean
  onSaveAnyway: () => void
  onCancel: () => void
}): React.ReactElement {
  const matches = duplicates?.matches ?? []
  const anyExact = matches.some((match) => match.exact)

  return (
    <Dialog
      open={duplicates !== null}
      onOpenChange={(open) => {
        if (!open && !isSaving) onCancel()
      }}
    >
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <AlertTriangle className="h-5 w-5 text-yellow-500" />
            {anyExact ? "This looks like a duplicate" : "This might be a duplicate"}
          </DialogTitle>
          <DialogDescription>
            {anyExact
              ? "A saved transaction has the same merchant, date, total and currency."
              : "A saved transaction has nearly the same total and date."}{" "}
            Nothing has been saved yet.
          </DialogDescription>
        </DialogHeader>

        {duplicates && (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="flex flex-col gap-4">
              {matches.map((match) => (
                <Card key={match.id} className="border-yellow-200 dark:border-yellow-900/50">
                  <CardHeader className="pb-3">
                    <CardTitle className="flex items-center justify-between gap-2 text-sm font-medium">
                      <span>{match.exact ? "Already saved (exact match)" : "Already saved (close match)"}</span>
                      {match.id && (
                        <Link
                          href={`/transactions/${match.id}`}
                          target="_blank"
                          className="flex items-center gap-1 text-xs font-normal underline"
                        >
                          Open <ExternalLink className="h-3 w-3" />
                        </Link>
                      )}
                    </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <SummaryRows summary={match} />
                  </CardContent>
                </Card>
              ))}
            </div>
            <Card className="h-fit border-blue-200 dark:border-blue-900/50">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-medium">This receipt</CardTitle>
              </CardHeader>
              <CardContent>
                <SummaryRows summary={duplicates.draft} />
              </CardContent>
            </Card>
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel} disabled={isSaving}>
            Cancel
          </Button>
          <Button type="button" onClick={onSaveAnyway} disabled={isSaving}>
            {isSaving ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                Saving...
              </>
            ) : (
              "Save anyway"
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
