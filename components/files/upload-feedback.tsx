"use client"

import { skippedLabel, skippedLink, UploadResult } from "@/lib/files/upload-result"
import Link from "next/link"
import { toast } from "sonner"

// a toast, not inline text: it survives the navigation to /unsorted that follows a partly successful upload
export function reportUploadIssues(result: UploadResult | null | undefined): void {
  if (!result || (!result.skipped.length && !result.failed.length)) return

  const description = (
    <ul className="mt-1 space-y-1">
      {result.skipped.map((file, index) => {
        const href = skippedLink(file)
        return (
          <li key={`skipped-${index}`}>
            {skippedLabel(file)}
            {href && (
              <>
                {" "}
                <Link href={href} className="underline">
                  open
                </Link>
              </>
            )}
          </li>
        )
      })}
      {result.failed.map((file, index) => (
        <li key={`failed-${index}`}>
          {file.name}: {file.error}
        </li>
      ))}
    </ul>
  )

  const title =
    result.uploaded > 0
      ? `Uploaded ${result.uploaded}; ${result.skipped.length + result.failed.length} not added`
      : "Nothing new uploaded"
  toast.warning(title, { description, duration: 15_000 })
}
