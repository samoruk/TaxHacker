import { withSentryConfig } from "@sentry/nextjs"
import { execSync } from "child_process"
import type { NextConfig } from "next"

// the image build has no .git (dockerignored), so it passes GIT_COMMIT as a build arg; dev reads it from git
function gitCommit(): string {
  if (process.env.GIT_COMMIT) return process.env.GIT_COMMIT
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim()
  } catch {
    return ""
  }
}

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_GIT_COMMIT: gitCommit(),
  },
  eslint: {
    ignoreDuringBuilds: true, // TODO: fixme
  },
  experimental: {
    serverActions: {
      bodySizeLimit: "256mb",
    },
    // the middleware buffers every matched request body and cuts it at 10 MB by default, which broke 20 MB report
    // uploads and backup restores; it needs the server actions limit
    // matches MAX_BACKUP_SIZE in the restore action; the multipart framing counts toward the cap
    middlewareClientMaxBodySize: "256mb",
  },
}

const isSentryEnabled = process.env.NEXT_PUBLIC_SENTRY_DSN && process.env.SENTRY_ORG && process.env.SENTRY_PROJECT

export default isSentryEnabled
  ? withSentryConfig(nextConfig, {
      silent: !process.env.CI,
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      disableLogger: true,
      widenClientFileUpload: true,
      tunnelRoute: "/monitoring",
    })
  : nextConfig
