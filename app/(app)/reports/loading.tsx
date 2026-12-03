import { Skeleton } from "@/components/ui/skeleton"

export default function Loading(): React.ReactElement {
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-2 mb-8">
        <h2 className="flex flex-row gap-3 md:gap-5">
          <span className="text-3xl font-bold tracking-tight">Reports</span>
          <Skeleton className="h-10 w-16" />
        </h2>
      </header>
      <main className="flex flex-col gap-4">
        <Skeleton className="h-28 w-full" />
        <Skeleton className="h-9 max-w-md" />
        <div className="flex flex-col gap-3 w-full">
          {[...Array(8)].map((_, i) => (
            <Skeleton key={i} className="h-16" />
          ))}
        </div>
      </main>
    </>
  )
}
