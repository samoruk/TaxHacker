import { BackupAgeLevel, BackupSummary } from "@/lib/backups/status"

const LEVEL_CLASS: Record<BackupAgeLevel, string> = {
  ok: "text-green-700 dark:text-green-400",
  warn: "text-amber-700 dark:text-amber-400",
  bad: "text-red-600 dark:text-red-400",
}

export function BackupStatusLabel({ summary }: { summary: BackupSummary }): React.ReactElement {
  return (
    <span className="min-w-0 truncate" title={summary.title}>
      {summary.parts.map((part, index) => (
        <span key={part.name}>
          {index > 0 && " · "}
          {part.name} <span className={LEVEL_CLASS[part.level]}>{part.label}</span>
        </span>
      ))}
    </span>
  )
}
