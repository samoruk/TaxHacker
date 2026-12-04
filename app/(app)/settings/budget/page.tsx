import { BudgetForm } from "@/components/settings/budget-form"
import { getCurrentUser } from "@/lib/auth"
import { parseBudget } from "@/lib/budget/budget"
import { getSettings } from "@/models/settings"

export default async function BudgetSettingsPage() {
  const user = await getCurrentUser()
  const settings = await getSettings(user.id)

  return (
    <div className="w-full max-w-2xl">
      <BudgetForm budget={parseBudget(settings)} currency={settings.default_currency ?? ""} />
    </div>
  )
}
