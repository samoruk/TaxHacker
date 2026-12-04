import { CheckCard } from "@/components/health/check-card"
import { getCurrentUser } from "@/lib/auth"
import { healthSections } from "@/lib/health/view"
import { getHealthChecks } from "@/models/health"
import { CircleCheck } from "lucide-react"
import { Metadata } from "next"

export const metadata: Metadata = {
  title: "Data health",
  description: "Data problems in your receipts and where to fix them",
}

export default async function HealthPage(): Promise<React.ReactElement> {
  const user = await getCurrentUser()
  const { problems, info, clear, problemCount } = healthSections(await getHealthChecks(user.id))

  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-2 mb-8">
        <h2 className="flex flex-row gap-3 md:gap-5">
          <span className="text-3xl font-bold tracking-tight">Data health</span>
          <span className="text-3xl tracking-tight opacity-20">{problemCount}</span>
        </h2>
      </header>

      <main className="flex flex-col gap-8">
        {problems.length > 0 ? (
          <section className="flex flex-col gap-4">
            <h3 className="text-xl font-semibold tracking-tight">Problems</h3>
            <div className="grid gap-4 xl:grid-cols-2">
              {problems.map((check) => (
                <CheckCard key={check.id} check={check} />
              ))}
            </div>
          </section>
        ) : (
          <div className="flex items-center gap-3 rounded-md border p-4">
            <CircleCheck className="h-6 w-6 shrink-0 text-green-600 dark:text-green-500" />
            <div>
              <p className="font-medium">All clear</p>
              <p className="text-sm text-muted-foreground">No data problems found.</p>
            </div>
          </div>
        )}

        {info.length > 0 && (
          <section className="flex flex-col gap-4">
            <h3 className="text-xl font-semibold tracking-tight">Worth a look</h3>
            <div className="grid gap-4 xl:grid-cols-2">
              {info.map((check) => (
                <CheckCard key={check.id} check={check} />
              ))}
            </div>
          </section>
        )}

        {clear.length > 0 && (
          <p className="text-sm text-muted-foreground">
            Nothing found: {clear.map((check) => check.title).join(", ")}.
          </p>
        )}
      </main>
    </>
  )
}
