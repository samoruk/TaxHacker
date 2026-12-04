"use client"

import { FormError } from "@/components/forms/error"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { BACKUP_MAX_FILE_BYTES } from "@/lib/backups/metadata"
import { restoreHeading } from "@/lib/backups/partial"
import { rebuildCounters, SubCategoryRemap } from "@/lib/items/rebuild"
import { Download, Eye, Loader2, RefreshCw } from "lucide-react"
import Link from "next/link"
import { useActionState } from "react"
import { previewItemRebuildAction, rebuildItemDataAction, restoreBackupAction } from "./actions"

function SubCategoryRemapList({ remap }: { remap: SubCategoryRemap[] }) {
  return (
    <ul className="list-disc list-inside">
      {remap.map(({ from, to, count }) => (
        <li key={from}>
          &ldquo;{from}&rdquo; &rarr; {to === null ? "none" : <>&ldquo;{to}&rdquo;</>}: {count}
        </li>
      ))}
    </ul>
  )
}

export default function BackupSettingsPage() {
  const [restoreState, restoreBackup, restorePending] = useActionState(restoreBackupAction, null)
  const [rebuildState, rebuildItems, rebuildPending] = useActionState(rebuildItemDataAction, null)
  const [previewState, previewRebuild, previewPending] = useActionState(previewItemRebuildAction, null)

  return (
    <div className="container flex flex-col gap-4">
      <div className="flex flex-col gap-4">
        <h1 className="text-2xl font-bold">Download backup</h1>
        <div className="flex flex-row gap-4">
          <Link href="/settings/backups/data">
            <Button>
              <Download /> Download Data Archive
            </Button>
          </Link>
        </div>
        <div className="text-sm text-muted-foreground max-w-xl">
          Inside the archive you will find the uploaded files and reports up to {BACKUP_MAX_FILE_BYTES / 1024 / 1024} MB
          each, as well as JSON files for transactions, categories, projects, fields, currencies, and settings. Larger
          or unreadable files are left out and listed in metadata.json, and a restore reports how many. You can view,
          edit or migrate your data to another service.
        </div>
      </div>

      <Card className="flex flex-col gap-2 mt-8 p-5 max-w-xl">
        <h2 className="text-xl font-semibold">Rebuild item data</h2>
        <p className="text-sm text-muted-foreground">
          Creates line-item rows for transactions that only have items in their extra data, fills missing product names,
          pack sizes and unit prices, moves sub-categories onto the fixed list, and hashes uploaded files for the
          duplicate check. Safe to run more than once.
        </p>
        <div className="flex flex-row flex-wrap gap-2">
          <form action={previewRebuild}>
            <Button type="submit" variant="ghost" disabled={previewPending || rebuildPending}>
              {previewPending ? <Loader2 className="animate-spin" /> : <Eye />} Preview sub-category changes
            </Button>
          </form>
          <form action={rebuildItems}>
            <Button type="submit" variant="outline" disabled={rebuildPending}>
              {rebuildPending ? (
                <>
                  <Loader2 className="animate-spin" /> Rebuilding item data...
                </>
              ) : (
                <>
                  <RefreshCw /> Rebuild item data
                </>
              )}
            </Button>
          </form>
        </div>
        {previewState?.error && <FormError>{previewState.error}</FormError>}
        {previewState?.success && previewState.data && (
          <div className="flex flex-col gap-2 text-sm">
            {previewState.data.subCategoryRemap.length === 0 ? (
              <p>All item sub-categories are already on the list.</p>
            ) : (
              <>
                <p className="font-semibold">The rebuild will change these sub-categories (item rows):</p>
                <SubCategoryRemapList remap={previewState.data.subCategoryRemap} />
              </>
            )}
          </div>
        )}
        {rebuildState?.error && <FormError>{rebuildState.error}</FormError>}
        {rebuildState?.success && rebuildState.data && (
          <div className="flex flex-col gap-2 text-sm">
            <ul className="list-disc list-inside">
              {Object.entries(rebuildCounters(rebuildState.data)).map(([key, value]) => (
                <li key={key}>
                  <span className="font-bold">{key}</span>: {value}
                </li>
              ))}
            </ul>
            {rebuildState.data.subCategoryRemap.length > 0 && (
              <div>
                <p className="font-semibold">Sub-categories changed (item rows):</p>
                <SubCategoryRemapList remap={rebuildState.data.subCategoryRemap} />
              </div>
            )}
            {rebuildState.data.duplicateFiles.length > 0 && (
              <div>
                <p className="font-semibold">Duplicate uploads of another file:</p>
                <ul className="list-disc list-inside">
                  {rebuildState.data.duplicateFiles.map((file) => (
                    <li key={file.id}>
                      {file.filename || file.id} ({file.heldBefore ? "already held by another file: " : "same as "}
                      {file.sameAsFilename || file.sameAs})
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </Card>

      <Card className="flex flex-col gap-2 mt-16 p-5 bg-red-100 max-w-xl">
        <h2 className="text-xl font-semibold">Restore from a backup</h2>
        <p className="text-sm text-muted-foreground">
          ⚠️ This action is irreversible. Restoring from a backup will delete all existing data from your current
          database and remove all uploaded files. Be careful and make a backup first!
        </p>
        <form action={restoreBackup}>
          <div className="flex flex-col gap-4 pt-4">
            <label>
              <input type="file" name="file" required />
            </label>
            <label className="flex flex-row gap-2 items-center">
              <input type="checkbox" name="removeExistingData" required />
              <span className="text-red-500">I undestand that it will permanently delete all existing data</span>
            </label>
            <Button type="submit" variant="destructive" disabled={restorePending}>
              {restorePending ? (
                <>
                  <Loader2 className="animate-spin" /> Restoring from backup... (it can take a while)
                </>
              ) : (
                "Restore from backup"
              )}
            </Button>
          </div>
        </form>
        {restoreState?.error && <FormError>{restoreState.error}</FormError>}
      </Card>

      {restoreState?.success && (
        <Card
          className={`flex flex-col gap-2 p-5 max-w-xl ${restoreState.data?.partial ? "bg-amber-100" : "bg-green-100"}`}
        >
          <h2 className="text-xl font-semibold">{restoreHeading(restoreState.data?.partial ?? false)}</h2>
          <p className="text-sm text-muted-foreground">You can now continue using the app. Import stats:</p>
          <ul className="list-disc list-inside">
            {Object.entries(restoreState.data?.counters || {}).map(([key, value]) => (
              <li key={key}>
                <span className="font-bold">{key}</span>: {value} items
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}
