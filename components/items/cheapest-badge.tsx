import { Badge } from "@/components/ui/badge"

export function CheapestBadge({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <Badge
      variant="secondary"
      className="bg-green-100 text-green-800 hover:bg-green-100 dark:bg-green-900 dark:text-green-100 dark:hover:bg-green-900"
    >
      {children}
    </Badge>
  )
}
