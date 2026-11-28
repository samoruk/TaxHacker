import { Skeleton } from "@/components/ui/skeleton"

export default function Loading(): React.ReactElement {
  return (
    <div className="flex flex-col gap-6 max-w-6xl">
      <header className="flex flex-col gap-2">
        <Skeleton className="h-5 w-20" />
        <Skeleton className="h-9 w-80" />
        <Skeleton className="h-5 w-64" />
      </header>
      <Skeleton className="h-32 w-full" />
      <div className="flex flex-col gap-3 w-full">
        {[...Array(8)].map((_, i) => (
          <Skeleton key={i} className="h-8" />
        ))}
      </div>
    </div>
  )
}
