import ScreenDropArea from "@/components/files/screen-drop-area"
import MobileMenu from "@/components/sidebar/mobile-menu"
import { AppSidebar } from "@/components/sidebar/sidebar"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { Toaster } from "@/components/ui/sonner"
import { getCurrentUser } from "@/lib/auth"
import { backupSummary } from "@/lib/backups/status"
import config from "@/lib/config"
import { getBackupStatus } from "@/models/backup-status"
import { getUnsortedFilesCount } from "@/models/files"
import { getHealthProblemCount } from "@/models/health"
import type { Metadata, Viewport } from "next"
import "../globals.css"
import { NotificationProvider } from "./context"

export const metadata: Metadata = {
  title: {
    template: "%s | TaxHacker",
    default: config.app.title,
  },
  description: config.app.description,
  icons: {
    icon: "/favicon.ico",
    shortcut: "/favicon.ico",
    apple: "/apple-touch-icon.png",
  },
  manifest: "/site.webmanifest",
}

export const viewport: Viewport = {
  themeColor: "#ffffff",
}

// the badge is a hint: a failing check must never take every page down with it
async function safeHealthProblemCount(userId: string): Promise<number | null> {
  try {
    return await getHealthProblemCount(userId)
  } catch (error) {
    console.error("Failed to count data health problems:", error)
    return null
  }
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser()
  const [unsortedFilesCount, backupStatus, healthProblemCount] = await Promise.all([
    getUnsortedFilesCount(user.id),
    getBackupStatus(),
    safeHealthProblemCount(user.id),
  ])
  // ages are worked out here so server and client render the same label
  const backupSummaryLabel = backupSummary(backupStatus.box, backupStatus.laptop, new Date())

  const userProfile = {
    id: user.id,
    name: user.name || "",
    email: user.email,
    avatar: user.avatar || undefined,
    storageUsed: user.storageUsed || 0,
    storageLimit: user.storageLimit || -1,
    tokenBalance: user.tokenBalance || 0,
  }

  return (
    <NotificationProvider>
      <ScreenDropArea>
        <SidebarProvider>
          <MobileMenu unsortedFilesCount={unsortedFilesCount} healthProblemCount={healthProblemCount} />
          <AppSidebar
            profile={userProfile}
            unsortedFilesCount={unsortedFilesCount}
            healthProblemCount={healthProblemCount}
            backupSummary={backupSummaryLabel}
            isSelfHosted={config.selfHosted.isEnabled}
          />
          <SidebarInset className="w-full h-full mt-[60px] md:mt-0 overflow-auto">{children}</SidebarInset>
        </SidebarProvider>
        <Toaster />
      </ScreenDropArea>
    </NotificationProvider>
  )
}

export const dynamic = "force-dynamic"
