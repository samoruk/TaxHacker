import { prisma } from "@/lib/db"
import { cache } from "react"

export type SettingsMap = Record<string, string>

export const getSettings = cache(async (userId: string): Promise<SettingsMap> => {
  const settings = await prisma.setting.findMany({
    where: { userId },
  })
  return settings.reduce((acc, setting) => {
    acc[setting.code] = setting.value || ""
    return acc
  }, {} as SettingsMap)
})

// for settings maps handed to client components: API keys must never be serialized into the page
export function withoutApiKeys(settings: SettingsMap): SettingsMap {
  return Object.fromEntries(Object.entries(settings).filter(([code]) => !code.endsWith("_api_key")))
}

export const updateSettings = cache(async (userId: string, code: string, value: string | undefined) => {
  return await prisma.setting.upsert({
    where: { userId_code: { code, userId } },
    update: { value },
    create: {
      code,
      value,
      name: code,
      userId,
    },
  })
})
