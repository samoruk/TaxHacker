import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import {
  AI_USAGE_KIND_LABELS,
  cacheReadShare,
  formatShare,
  formatTokens,
  formatUsd,
  KindUsage,
  ModelAnalysisCost,
  MonthUsage,
} from "@/lib/ai-usage/summary"
import { barPercent, monthLabel } from "@/lib/insights/format"

function Stat({ label, value }: { label: string; value: string }): React.ReactElement {
  return (
    <div className="flex flex-col gap-1 rounded-md border p-3">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-lg font-semibold tabular-nums">{value}</span>
    </div>
  )
}

function Heading({ children }: { children: React.ReactNode }): React.ReactElement {
  return <h4 className="text-sm font-medium text-muted-foreground">{children}</h4>
}

function KindBars({ kinds }: { kinds: KindUsage[] }): React.ReactElement {
  const max = Math.max(0, ...kinds.map((kind) => kind.costMicroUsd))
  return (
    <ul className="flex flex-col gap-2">
      {kinds.map((kind) => {
        const label = AI_USAGE_KIND_LABELS[kind.kind]
        const value = formatUsd(kind.costMicroUsd)
        const calls = `${kind.calls} call${kind.calls === 1 ? "" : "s"}`
        return (
          <li
            key={kind.kind}
            title={`${label}: ${value}, ${calls}`}
            className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 sm:grid-cols-[minmax(8rem,12rem)_minmax(0,1fr)_6.5rem]"
          >
            <span className="flex min-w-0 items-baseline gap-2 text-sm">
              <span className="truncate">{label}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{calls}</span>
            </span>
            <span className="text-right text-sm tabular-nums sm:order-last">{value}</span>
            <span className="col-span-2 h-3 sm:col-span-1">
              <span
                className="block h-full rounded-r-[4px] bg-chart-2 transition-opacity group-hover:opacity-75"
                style={{ width: `${barPercent(kind.costMicroUsd, max)}%` }}
              />
            </span>
          </li>
        )
      })}
    </ul>
  )
}

export function AiUsageCard({
  months,
  kinds,
  perModel,
}: {
  months: MonthUsage[]
  kinds: KindUsage[]
  perModel: ModelAnalysisCost[]
}): React.ReactElement {
  const [current] = months
  const unpriced = months.reduce((sum, month) => sum + month.unpriced, 0)

  return (
    <section className="flex flex-col gap-6 rounded-md border p-4">
      <div className="flex flex-col gap-1">
        <h3 className="text-xl font-semibold tracking-tight">AI usage</h3>
        <p className="text-sm text-muted-foreground">
          Every analysis, re-extract, Ask AI and model comparison, priced when it ran. Costs are estimates in US$.
        </p>
      </div>

      {current && (
        <div className="flex flex-col gap-2">
          <Heading>This month ({monthLabel(current.month)})</Heading>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Calls" value={String(current.calls)} />
            <Stat label="Tokens" value={formatTokens(current.tokens)} />
            <Stat label="Cost" value={formatUsd(current.costMicroUsd)} />
            <Stat label="Read from cache" value={formatShare(cacheReadShare(current))} />
          </div>
        </div>
      )}

      {unpriced > 0 && (
        <p className="rounded-md border border-dashed p-3 text-sm">
          {unpriced} call{unpriced === 1 ? " has" : "s have"} no price set: the tokens count, the cost leaves{" "}
          {unpriced === 1 ? "it" : "them"} out. Enter the model&apos;s price below.
        </p>
      )}

      <div className="flex flex-col gap-2">
        <Heading>This month by kind</Heading>
        <KindBars kinds={kinds} />
      </div>

      <div className="flex flex-col gap-2">
        <Heading>Last {months.length} months</Heading>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Month</TableHead>
              <TableHead className="text-right">Calls</TableHead>
              <TableHead className="text-right">Tokens</TableHead>
              <TableHead className="text-right">Cost</TableHead>
              <TableHead className="text-right">Read from cache</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody className="tabular-nums">
            {months.map((month) => (
              <TableRow key={month.month}>
                <TableCell>{monthLabel(month.month)}</TableCell>
                <TableCell className="text-right">{month.calls}</TableCell>
                <TableCell className="text-right">{formatTokens(month.tokens)}</TableCell>
                <TableCell className="text-right">
                  {formatUsd(month.costMicroUsd)}
                  {month.unpriced > 0 && <span className="text-muted-foreground"> + {month.unpriced} unpriced</span>}
                </TableCell>
                <TableCell className="text-right">{formatShare(cacheReadShare(month))}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="flex flex-col gap-2">
        <Heading>Cost per analysis, last {months.length} months</Heading>
        {perModel.length ? (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Model</TableHead>
                <TableHead className="text-right">Analyses</TableHead>
                <TableHead className="text-right">Average tokens</TableHead>
                <TableHead className="text-right">Average cost</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="tabular-nums">
              {perModel.map((model) => (
                <TableRow key={model.model}>
                  <TableCell className="font-mono text-xs">{model.model}</TableCell>
                  <TableCell className="text-right">{model.calls}</TableCell>
                  <TableCell className="text-right">{formatTokens(model.meanTokens)}</TableCell>
                  <TableCell className="text-right">
                    {model.meanCostMicroUsd === null ? "no price set" : formatUsd(model.meanCostMicroUsd)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <p className="text-sm text-muted-foreground">No successful analyses in this period yet.</p>
        )}
        <p className="text-xs text-muted-foreground">Successful analyses and model comparisons only.</p>
      </div>
    </section>
  )
}
