import { Skeleton } from "@/components/ui/skeleton"

export default function Loading(): React.ReactElement {
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-2 mb-8">
        <h2 className="text-3xl font-bold tracking-tight">Data health</h2>
      </header>
      <main className="flex flex-col gap-4">
        <Skeleton className="h-7 w-40" />
        <div className="grid gap-4 xl:grid-cols-2">
          {[...Array(4)].map((_, i) => (
            <Skeleton key={i} className="h-40" />
          ))}
        </div>
      </main>
    </>
  )
}
