"use client"

import { TakePhotoButton } from "@/components/files/take-photo-button"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { useSidebar } from "@/components/ui/sidebar"
import config from "@/lib/config"
import { healthBadge } from "@/lib/health/view"
import { ChartColumn, HeartPulse, ScrollText, ShoppingBasket } from "lucide-react"
import Link from "next/link"

export default function MobileMenu({
  unsortedFilesCount,
  healthProblemCount,
}: {
  unsortedFilesCount: number
  healthProblemCount: number | null
}) {
  const { toggleSidebar } = useSidebar()
  const healthBadgeLabel = healthBadge(healthProblemCount)

  return (
    <menu className="flex flex-row gap-2 p-2 items-center justify-between fixed top-0 left-0 w-full z-50 border-b-2 border-solid bg-background md:hidden">
      <Avatar className="h-10 w-10 rounded-lg cursor-pointer" onClick={toggleSidebar}>
        <AvatarImage src="/logo/256.png" />
        <AvatarFallback className="rounded-lg">AI</AvatarFallback>
      </Avatar>
      <Link href="/" className="text-lg font-bold">
        {config.app.title}
      </Link>
      <div className="flex items-center gap-1">
        <Link href="/items" aria-label="Items" className="flex h-9 w-9 items-center justify-center rounded-md">
          <ShoppingBasket className="h-5 w-5" />
        </Link>
        <Link href="/insights" aria-label="Insights" className="flex h-9 w-9 items-center justify-center rounded-md">
          <ChartColumn className="h-5 w-5" />
        </Link>
        <Link href="/reports" aria-label="Reports" className="flex h-9 w-9 items-center justify-center rounded-md">
          <ScrollText className="h-5 w-5" />
        </Link>
        {/* the header is tight on a phone, so the icon only shows while there is something to fix */}
        {healthBadgeLabel && (
          <Link
            href="/health"
            aria-label={`Data health: ${healthBadgeLabel} problems`}
            className="relative flex h-9 w-9 items-center justify-center rounded-md"
          >
            <HeartPulse className="h-5 w-5" />
            <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-medium text-primary-foreground">
              {healthBadgeLabel}
            </span>
          </Link>
        )}
        <TakePhotoButton compact />
        <Link
          href="/unsorted"
          className="flex h-6 w-6 items-center justify-center rounded-full bg-primary text-sm font-medium text-primary-foreground"
        >
          {unsortedFilesCount}
        </Link>
      </div>
    </menu>
  )
}
