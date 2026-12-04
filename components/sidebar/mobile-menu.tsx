"use client"

import { TakePhotoButton } from "@/components/files/take-photo-button"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { useSidebar } from "@/components/ui/sidebar"
import config from "@/lib/config"
import { ChartColumn, ScrollText, ShoppingBasket } from "lucide-react"
import Link from "next/link"

export default function MobileMenu({ unsortedFilesCount }: { unsortedFilesCount: number }) {
  const { toggleSidebar } = useSidebar()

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
