import { Card } from "@/components/ui/card"
import { HealthCheck, HealthDetail } from "@/lib/health/checks"
import { fixLink, isFileLink, visibleDetails } from "@/lib/health/view"
import { cn } from "@/lib/utils"
import { ArrowRight, Info, TriangleAlert } from "lucide-react"
import Link from "next/link"

function DetailLink({ href, children }: { href: string; children: React.ReactNode }): React.ReactElement {
  if (isFileLink(href)) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className="hover:underline break-all">
        {children}
      </a>
    )
  }
  return (
    <Link href={href} className="hover:underline break-words">
      {children}
    </Link>
  )
}

function DetailRow({ detail }: { detail: HealthDetail }): React.ReactElement {
  return (
    <li className="flex flex-col gap-1 py-2 text-sm">
      <div className="flex flex-wrap items-baseline gap-x-2">
        {detail.href ? (
          <DetailLink href={detail.href}>{detail.label}</DetailLink>
        ) : (
          <span className="break-words">{detail.label}</span>
        )}
        {detail.note && <span className="text-muted-foreground">{detail.note}</span>}
      </div>
      {detail.links && detail.links.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {detail.links.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="rounded-md border px-2 py-0.5 text-xs text-muted-foreground hover:text-foreground"
            >
              {link.label}
            </Link>
          ))}
        </div>
      )}
    </li>
  )
}

export function CheckCard({ check }: { check: HealthCheck }): React.ReactElement {
  const fix = fixLink(check)
  const { shown, more } = visibleDetails(check.details)
  const isProblem = check.level === "problem"

  return (
    <Card
      id={check.id}
      className={cn("flex flex-col gap-3 p-4", isProblem && "border-amber-300 dark:border-amber-700")}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <span
            className={cn(
              "flex items-center gap-1 text-xs font-medium uppercase tracking-wide",
              isProblem ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground"
            )}
          >
            {isProblem ? <TriangleAlert className="h-3.5 w-3.5" /> : <Info className="h-3.5 w-3.5" />}
            {isProblem ? "Problem" : "Info"}
          </span>
          <h3 className="text-lg font-semibold leading-tight">{check.title}</h3>
          <p className="text-sm text-muted-foreground">{check.description}</p>
        </div>
        <span className="shrink-0 text-3xl font-semibold tabular-nums">{check.count.toLocaleString("en-NZ")}</span>
      </div>

      {shown.length > 0 && (
        <ul className="divide-y border-t">
          {shown.map((detail, index) => (
            <DetailRow key={`${detail.href ?? detail.label}-${index}`} detail={detail} />
          ))}
        </ul>
      )}
      {more > 0 && <p className="text-sm text-muted-foreground">and {more.toLocaleString("en-NZ")} more</p>}

      {fix && (
        <Link href={fix.href} className="flex items-center gap-1 self-start text-sm font-medium hover:underline">
          {fix.label}
          <ArrowRight className="h-4 w-4" />
        </Link>
      )}
    </Card>
  )
}
