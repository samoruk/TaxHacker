# CLAUDE.md - TaxHacker Development Guide

## Common Commands
- `npm run dev` - Start dev server on port 7331 with turbopack
- `npm run build` - Build for production (runs prisma generate first)
- `npm run start` - Start production server (runs migrations and seed)
- `npm run lint` - Run Next.js linter
- `npm test` - Run unit tests (Vitest)
- `npm run typecheck:test` - Type-check test files (excluded from the app tsconfig)
- `npx prettier --write .` - Format code with Prettier

## Database
- `npx prisma migrate dev` - Create and apply migrations in development
- `npx prisma studio` - Open Prisma database UI
- `npm run seed` - Run database seed script

## Code Style Guidelines
- Use TypeScript for all files
- 2 space indentation, double quotes, no semicolons
- 120 character line width
- Import order: React, external libs, internal modules
- Component files: PascalCase, other files: kebab-case
- Use React functional components with explicit return types
- Handle errors with try/catch blocks; propagate error objects
- For async operations, return {success, data, error} pattern
- Tested logic lives in pure modules under `lib/**` and `ai/**` (no DB), with `*.test.ts` beside them
- `tools/analysis/export.sql` is the allow-list of what leaves the box (column names follow Prisma `@map`), `tools/analysis/subcategories.py` mirrors `lib/items/sub-categories.ts`, and `tools/analysis/query.py` is the read-only entry point to the snapshot

## React & Next.js
- Use Next.js App Router and Server Components where appropriate
- Separate data fetching from UI components
- Use shadcn/ui components with consistent styling
- Uploaded HTML (reports, and any File preview that is not a raster image or PDF) is only ever served with the sandbox CSP from `lib/reports/headers.ts`, never inline from the app origin
- Uploaded single-page raster images are stored as WebP (2400 px max) by `storeUploadedFiles`; `contentHash` and `metadata.sourceHash` hold the original upload's digest
- Item sub-categories come only from `SUB_CATEGORIES` (`lib/items/sub-categories.ts`), via `normalizeSubCategory`
- Item writes go through `enrichItems`; restored rows skip it and are normalised by the `rebuildItemData` run after a restore
- An items-only write keeps the rest of `extra`: use `replaceTransactionItems` / `mergeExtraItems`, not `updateTransaction`
- Backup status files live in `data/backup-status/` (next to uploads, never inside); deploy scripts write them, the app only reads
- Every AI call, failed ones with usage included, goes through `recordAiCall` (`lib/analyze-file.ts`): it debits tokens and writes the `ai_usage` row
- Model prices come from `MODEL_PRICES` in `ai/pricing.ts` (Anthropic entries from the `claude-api` skill, never from memory) plus the `ai_model_prices` setting override
- Anthropic prompt caching (`cache: true`) is only for kind `analyze`; other kinds send prompts uncached
- The health badge in `app/(app)/layout.tsx` must never throw: its count is wrapped so a failing check hides the badge