import { Skeleton } from "@/components/ui/skeleton"

export default function Loading(): React.ReactElement {
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-4 mb-4">
        <h2 className="text-3xl font-bold tracking-tight">Insights</h2>
        <Skeleton className="h-8 w-80" />
      </header>
      <main className="flex flex-col gap-6">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[...Array(4)].map((_, i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
        <Skeleton className="h-64 w-full" />
        <div className="grid gap-6 xl:grid-cols-2">
          <Skeleton className="h-72" />
          <Skeleton className="h-72" />
        </div>
      </main>
    </>
  )
}
