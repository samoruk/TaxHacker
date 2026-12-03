import { Skeleton } from "@/components/ui/skeleton"

export default function Loading(): React.ReactElement {
  return (
    <div className="flex flex-col gap-4 h-[calc(100dvh-60px-2rem)] md:h-[calc(100dvh-2rem)] min-h-[480px]">
      <header className="flex flex-col gap-3">
        <Skeleton className="h-5 w-20" />
        <div className="flex flex-wrap items-start justify-between gap-3">
          <Skeleton className="h-8 w-80" />
          <div className="flex flex-wrap gap-2">
            {[...Array(4)].map((_, i) => (
              <Skeleton key={i} className="h-9 w-28" />
            ))}
          </div>
        </div>
        <Skeleton className="h-6 w-48" />
      </header>
      <Skeleton className="w-full flex-1" />
    </div>
  )
}
