import { aiUsageFromBackupRow, aiUsageToBackupRow } from "@/lib/ai-usage/backup-rows"
import { parseFileAnalysis } from "@/lib/analyze-file"
import { prisma } from "@/lib/db"
import {
  ARCHIVED_FIELD_TYPES,
  ArchivedFieldTypes,
  connectByCode,
  ModelRestoreResult,
  parseArchivedRecords,
  preprocessRowData,
} from "@/lib/backups/rows"
import { archivedDate, itemsFromBackupRows, itemsToBackupRows } from "@/lib/items/backup-rows"
import { reportFromBackupRow, reportToBackupRow } from "@/lib/reports/backup-rows"
import { reportFilePath } from "@/lib/reports/upload"

type BackupSetting = {
  filename: string
  model: any
  include?: Record<string, unknown>
  omit?: Record<string, boolean>
  // the restore gets the archived JSON as it is and normalises every field itself
  raw?: boolean
  // non-text columns the restore converts from the archived JSON; every other column stays as archived
  types?: ArchivedFieldTypes
  backup: (userId: string, row: any) => Record<string, any>
  restore: (userId: string, json: Record<string, any>) => any
}

// Ordering is important here
export const MODEL_BACKUP: BackupSetting[] = [
  {
    filename: "settings.json",
    model: prisma.setting,
    backup: (userId: string, row: any) => {
      return {
        id: row.id,
        code: row.code,
        name: row.name,
        description: row.description,
        value: row.value,
      }
    },
    restore: (userId: string, json: any) => {
      return {
        code: json.code,
        name: json.name,
        description: json.description,
        value: json.value,
        user: {
          connect: {
            id: userId,
          },
        },
      }
    },
  },
  {
    filename: "currencies.json",
    model: prisma.currency,
    backup: (userId: string, row: any) => {
      return {
        id: row.id,
        code: row.code,
        name: row.name,
      }
    },
    restore: (userId: string, json: any) => {
      return {
        code: json.code,
        name: json.name,
        user: {
          connect: {
            id: userId,
          },
        },
      }
    },
  },
  {
    filename: "categories.json",
    types: ARCHIVED_FIELD_TYPES.categories,
    model: prisma.category,
    backup: (userId: string, row: any) => {
      return {
        id: row.id,
        code: row.code,
        name: row.name,
        color: row.color,
        llm_prompt: row.llm_prompt,
        createdAt: row.createdAt,
      }
    },
    restore: (userId: string, json: any) => {
      return {
        code: json.code,
        name: json.name,
        color: json.color,
        llm_prompt: json.llm_prompt,
        createdAt: json.createdAt,
        user: {
          connect: {
            id: userId,
          },
        },
      }
    },
  },
  {
    filename: "projects.json",
    types: ARCHIVED_FIELD_TYPES.projects,
    model: prisma.project,
    backup: (userId: string, row: any) => {
      return {
        id: row.id,
        code: row.code,
        name: row.name,
        color: row.color,
        llm_prompt: row.llm_prompt,
        createdAt: row.createdAt,
      }
    },
    restore: (userId: string, json: any) => {
      return {
        code: json.code,
        name: json.name,
        color: json.color,
        llm_prompt: json.llm_prompt,
        createdAt: json.createdAt,
        user: {
          connect: {
            id: userId,
          },
        },
      }
    },
  },
  {
    filename: "fields.json",
    types: ARCHIVED_FIELD_TYPES.fields,
    model: prisma.field,
    backup: (userId: string, row: any) => {
      return {
        id: row.id,
        code: row.code,
        name: row.name,
        type: row.type,
        llm_prompt: row.llm_prompt,
        options: row.options,
        isVisibleInList: row.isVisibleInList,
        isVisibleInAnalysis: row.isVisibleInAnalysis,
        isRequired: row.isRequired,
        isExtra: row.isExtra,
      }
    },
    restore: (userId: string, json: any) => {
      return {
        code: json.code,
        name: json.name,
        type: json.type,
        llm_prompt: json.llm_prompt,
        options: json.options,
        isVisibleInList: json.isVisibleInList,
        isVisibleInAnalysis: json.isVisibleInAnalysis,
        isRequired: json.isRequired,
        isExtra: json.isExtra,
        user: {
          connect: {
            id: userId,
          },
        },
      }
    },
  },
  {
    filename: "files.json",
    types: ARCHIVED_FIELD_TYPES.files,
    model: prisma.file,
    backup: (userId: string, row: any) => {
      return {
        id: row.id,
        filename: row.filename,
        path: row.path,
        metadata: row.metadata,
        isReviewed: row.isReviewed,
        mimetype: row.mimetype,
        createdAt: row.createdAt,
        // a reviewed file's analysis is cleared on save; undefined keeps the key out of the JSON
        analysis: row.isReviewed ? undefined : (row.analysis ?? undefined),
      }
    },
    restore: (userId: string, json: any) => {
      return {
        id: json.id,
        filename: json.filename,
        path: json.path ? json.path.replace(/^.*\/uploads\//, "") : "",
        metadata: json.metadata,
        isReviewed: json.isReviewed,
        mimetype: json.mimetype,
        // the rebuild keeps the oldest of identical files, so the archived upload time must survive a restore
        createdAt: archivedDate(json.createdAt),
        // older backups have no analysis, a malformed one is skipped; a Json? column takes undefined, not null
        analysis: (!json.isReviewed && parseFileAnalysis(json.analysis)) || undefined,
        user: {
          connect: {
            id: userId,
          },
        },
      }
    },
  },
  {
    filename: "transactions.json",
    types: ARCHIVED_FIELD_TYPES.transactions,
    model: prisma.transaction,
    // transactionitems has no userId, so items travel inside their transaction row
    include: { items: { orderBy: { createdAt: "asc" } } },
    backup: (userId: string, row: any) => {
      return {
        id: row.id,
        name: row.name,
        description: row.description,
        merchant: row.merchant,
        total: row.total,
        currencyCode: row.currencyCode,
        convertedTotal: row.convertedTotal,
        convertedCurrencyCode: row.convertedCurrencyCode,
        type: row.type,
        note: row.note,
        files: row.files,
        extra: row.extra,
        categoryCode: row.categoryCode,
        projectCode: row.projectCode,
        issuedAt: row.issuedAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        text: row.text,
        items: itemsToBackupRows(row.items),
      }
    },
    restore: (userId: string, json: any) => {
      const items = itemsFromBackupRows(json.items)
      return {
        id: json.id,
        name: json.name,
        description: json.description,
        merchant: json.merchant,
        total: json.total,
        currencyCode: json.currencyCode,
        convertedTotal: json.convertedTotal,
        convertedCurrencyCode: json.convertedCurrencyCode,
        type: json.type,
        note: json.note,
        files: json.files,
        extra: json.extra,
        issuedAt: json.issuedAt,
        items: items ? { create: items } : undefined,
        user: {
          connect: {
            id: userId,
          },
        },
        category: connectByCode(userId, json.categoryCode),
        project: connectByCode(userId, json.projectCode),
      }
    },
  },
  {
    filename: "reports.json",
    model: prisma.report,
    omit: { searchText: true },
    raw: true,
    backup: (userId: string, row: any) => reportToBackupRow(row),
    restore: (userId: string, json: any) => {
      const report = reportFromBackupRow(json)
      if (!report) throw new Error("Report row without a valid id")
      return {
        ...report,
        // an archived path that is not one of this report's own files is never trusted
        path: report.path ?? reportFilePath(report.id),
        user: {
          connect: {
            id: userId,
          },
        },
      }
    },
  },
  {
    filename: "ai_usage.json",
    types: ARCHIVED_FIELD_TYPES.ai_usage,
    model: prisma.aiUsage,
    backup: (userId: string, row: any) => aiUsageToBackupRow(row),
    restore: (userId: string, json: any) => {
      const usage = aiUsageFromBackupRow(json)
      if (!usage) throw new Error("Malformed AI usage row")
      return {
        ...usage,
        user: {
          connect: {
            id: userId,
          },
        },
      }
    },
  },
]

export async function modelToJSON(userId: string, backupSettings: BackupSetting): Promise<string> {
  const data = await backupSettings.model.findMany({
    where: { userId },
    include: backupSettings.include,
    omit: backupSettings.omit,
  })

  if (!data || data.length === 0) {
    return "[]"
  }

  return JSON.stringify(
    data.map((row: any) => backupSettings.backup(userId, row)),
    null,
    2
  )
}

export async function modelFromJSON(
  userId: string,
  backupSettings: BackupSetting,
  jsonContent: string,
  accept?: (data: Record<string, any>) => boolean
): Promise<ModelRestoreResult> {
  const result: ModelRestoreResult = { inserted: 0, failed: 0, unreadable: false }
  const records = parseArchivedRecords(backupSettings.filename, jsonContent)
  if (!records) return { ...result, unreadable: true }

  for (const rawRecord of records as Record<string, any>[]) {
    try {
      const record = backupSettings.raw ? rawRecord : preprocessRowData(rawRecord, backupSettings.types)
      const data = await backupSettings.restore(userId, record)
      if (accept && !accept(data)) continue
      await backupSettings.model.create({ data })
      result.inserted++
    } catch (error) {
      console.error(`Error importing a record from ${backupSettings.filename}:`, error)
      result.failed++
    }
  }
  return result
}
