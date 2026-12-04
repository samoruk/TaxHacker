# Data health page, AI cost tracking and model choice, grocery budget

## Overview
- three features from the 2026-12-05 brainstorm (items 8, 11, 15), for the single-user grocery-receipt setup on `me-mods`
- **data health** (item 8): a `/health` page with one card per data problem, each linking to where it is fixed, and a sidebar count of open problems
- **AI cost and model choice** (item 11): every AI call is recorded with its token breakdown and estimated cost; prompt caching for Anthropic; a "compare models" try-out on a saved receipt; cost per receipt per model in Settings → LLM; monthly AI cost on `/insights`
- **budget** (item 15): one monthly grocery budget plus optional per-sub-category budgets, shown on the dashboard card (pace and projected month end) and on `/insights` (budget line, over-budget months, sub-category markers)
- evidence: AI usage is only `console.log`ged (`ai/anthropic.ts`), analysis runs on `claude-opus-5-5` at ~5.9k input tokens with 0 cache reads; the data problems the brainstorm counted (14 mismatched receipts, 3 orphan files, 266 items without unit price, 12 → 10 merchant spellings, 49 duplicate suggestions after deploy) are spread over several pages; spend is ~$1.7k/month with no target

## Context (from discovery)
- files/components involved:
  - AI: `ai/analyze.ts` (`analyzeTransaction`, `analyzeText`, `AnalysisResult { output, tokensUsed, model }`), `ai/anthropic.ts` (images first, prompt text last in one user message; `tokensUsed = input + output`), `ai/llm-config.ts`, `ai/llm-defaults.ts` (`DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-5"`, `DEFAULT_OPENAI_MODEL = "gpt-4o-mini"`), `ai/prompt.ts`
  - AI call sites, all ending in `debitTokens` (`lib/analyze-file.ts`): `analyzeUnsortedFile` (`lib/analyze-file.ts`), `reextractTransactionItems` (`lib/reextract-items.ts`), `findDuplicatesWithAIAction` (`app/(app)/items/actions.ts`)
  - settings: `models/settings.ts` (`getSettings`, `updateSettings`, key/value per user), `app/(app)/settings/llm/page.tsx`, `components/settings/{llm-settings-form.tsx,side-nav.tsx}`
  - spend: `lib/insights/{spend.ts,format.ts}`, `models/stats.ts` (`getSpendTransactions`), `app/(app)/insights/page.tsx`, `components/insights/*`, `components/dashboard/month-spend-widget.tsx`
  - checks to reuse: `lib/items/reconcile.ts` (`reconcileItems`, `mismatchedTransactionIds`), `models/transaction-items.ts` (`getItemSums`, `getProductItemRows`), `lib/items/similar.ts` + `lib/items/ai-groups.ts` (suggestions), `lib/items/aggregate.ts` (`storeGroups`, `storeKey`), `lib/dates/check-issued-at.ts`, `lib/items/sub-categories.ts`
  - shell: `app/(app)/layout.tsx` (passes `unsortedFilesCount` and the backup summary to the sidebar), `components/sidebar/{sidebar.tsx,mobile-menu.tsx}`
  - backups: `models/backups.ts` (in-app export/restore table list; core tables required, others optional), `app/(app)/settings/backups/actions.ts`
  - transactions: `hooks/use-transaction-filters.tsx`, `models/transactions.ts` (`itemsCheck` filter), `components/transactions/edit.tsx` (re-extract lives here)
- related patterns found:
  - pure tested logic under `lib/**`/`ai/**` with `*.test.ts` beside it; modules that trust a `user` argument are not `"use server"`
  - Prisma migrations in `prisma/migrations/<timestamp>_<name>/`
  - JSON settings parsed by pure parsers that drop garbage (`parseDismissed`, `parseAISuggestions`)
  - no chart library: inline SVG / CSS bars, theme colours (`--chart-2`)
- dependencies identified:
  - model prices must come from the `claude-api` skill's pricing reference (load it; never from memory); OpenAI prices are not in it, so OpenAI models ship without a price and show "no price set" until the user enters one
  - prompt caching has a minimum cacheable prefix length per model; the `claude-api` skill states it — check before relying on it
  - no local database: UI checks happen on the box after deploy

## Development Approach
- **testing approach**: Regular (code first, then tests in the same task)
- complete each task fully before moving to the next
- make small, focused changes
- **CRITICAL: every task MUST include new/updated tests** for code changes in that task
  - tests are not optional - they are a required part of the checklist
  - write unit tests for new functions/methods
  - write unit tests for modified functions/methods
  - add new test cases for new code paths
  - update existing test cases if behavior changes
  - tests cover both success and error scenarios
- **CRITICAL: all tests must pass before starting next task** - no exceptions
- **CRITICAL: update this plan file when scope changes during implementation**
- run tests after each change
- maintain backward compatibility (old backups restore without the new table; missing settings mean "no budget", "no price override")
- never call a real AI provider while implementing; mock providers in tests

## Testing Strategy
- **unit tests**: Vitest (`npm test`), `npm run typecheck:test`, `npx tsc --noEmit`, `npm run lint`
- **e2e tests**: none in the project; UI checks are manual on the box after deploy
- **migration**: `npx prisma migrate diff` / `prisma validate` locally; applied by the app's start script on the box

## Progress Tracking
- mark completed items with `[x]` immediately when done
- add newly discovered tasks with ➕ prefix
- document issues/blockers with ⚠️ prefix
- update plan if implementation deviates from original scope
- keep plan in sync with actual work done

## Solution Overview
- **one place records AI calls**: `debitTokens` becomes `recordAiCall(userId, kind, provider, result)`, which debits the token balance as before and writes one `ai_usage` row; every call site passes its kind, failed calls with usage included
- **failed calls still carry usage**: refusal, `max_tokens`, no text output and JSON parse errors (Anthropic and OpenAI) return `{ success: false, error, data: { output: {}, tokensUsed, usage, model } }` (`ActionState.data` is already optional on failure), so the costliest failure, a truncated 16k-token Opus answer, is recorded
- **providers return a usage breakdown**: `AnalysisResult` gains `usage: { inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens }`, mapped by pure functions from each provider's usage object; `tokensUsed` stays for the balance and is defined as input + cache read + cache write + output, so it keeps its meaning once caching is on
- **server-side fallback**: a call that fell back is priced entirely at the answering model (`response.model`); fallbacks are rare, accepted as a known small error
- **cost is stored at call time** (US dollars, micro-dollar integer) from a code price list plus a per-model override setting, so a later price change does not rewrite history; a call with no known price stores `null` cost and still counts tokens
- **prompt caching**: for kind `analyze` only, the Anthropic request moves the prompt text into a cacheable `system` block ahead of the images, so the static part (instructions, fields, categories, known products) is cached across an "Analyze all" batch; re-extract prompts embed the receipt total and compare is one-off, so they are sent uncached (a cache write costs 1.25x and would never be read)
- **parallel first calls**: Analyze all runs 3 files at once (`MAX_IN_FLIGHT = 3` in `components/unsorted/analyze-queue.tsx`), so the first 3 calls all write the cache; accepted, reads start from call 4
- **compare models** reuses the analysis path on a saved receipt's files with a chosen model, records usage with kind `compare`, and never writes anything else
- **budget** lives in two settings parsed by a pure module; pace and projection are pure functions over the month's spend
- **health checks** are pure functions over data the page loads; the sidebar count uses only the cheap checks so every page load stays fast

## Technical Details
- **table `ai_usage`** (`AiUsage` model, `@@map("ai_usage")`, snake_case `@map` columns `user_id`, `created_at`, `input_tokens`, … like `prisma/migrations/20261203183145_reports/migration.sql`): `id uuid`, `userId uuid` (cascade), `createdAt`, `kind` (`analyze` | `reextract` | `group` | `compare`), `provider` (`anthropic` | `openai`), `model` (string, the model that answered), `ok` (bool), `inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens` (int, default 0), `costMicroUsd` (int, nullable); index `(userId, createdAt)`
- **usage mapping** (`ai/usage.ts`): `anthropicUsage(u)` → input = `input_tokens`, cacheRead = `cache_read_input_tokens ?? 0`, cacheWrite = `cache_creation_input_tokens ?? 0`, output = `output_tokens`; `openaiUsage(u)` → input = `input_tokens − input_tokens_details.cached_tokens`, cacheRead = cached, cacheWrite = 0, output = `output_tokens`; both tolerate missing fields
- **prices** (`ai/pricing.ts`): `MODEL_PRICES: Record<string, { input, output, cacheRead, cacheWrite }>` in US$ per million tokens, Anthropic entries from the `claude-api` skill with a one-line source comment; `priceFor(model, overrides)` matches exact model id, then the id with a date suffix stripped (both `-YYYYMMDD`, Anthropic, and `-YYYY-MM-DD`, OpenAI e.g. `gpt-4o-mini-2024-07-18`); `costMicroUsd(usage, price)` rounds once; overrides in setting `ai_model_prices` (JSON `{ model: price }`), parsed by `parsePriceOverrides`
- **reports** (`lib/ai-usage/summary.ts`, months via the existing `aucklandMonth` from `lib/insights/spend.ts`): `usageByMonth(rows)` (calls, tokens, cost, calls without price), `usageByKind(rows)` (this month's cost split by analyze / re-extract / Ask AI / compare, shown on Settings → LLM), `costPerAnalysis(rows)` per model (kind `analyze` + `compare`, ok only: mean tokens and mean cost)
- **prompt caching**: `buildAnthropicMessages(prompt, attachments, { cache })`; with `cache: true` (kind `analyze` only) the request is `system: [{ type: "text", text: prompt, cache_control: { type: "ephemeral" } }]` and the user message holds only the images (plus a short "Analyze the attached document." text if the API needs one); without it the shape is today's; text-only calls (`analyzeText`) keep the prompt as the user message; if the prompt is below the model's minimum cacheable length the cache simply does not engage (log a [decision] with the measured length)
- **one analyze-prompt builder**: extract `buildAnalyzePrompt(userId, settings)` (prompt + schema, known products included) from `lib/analyze-file.ts` and use it in `analyzeUnsortedFile` and in compare
- **compare models**: `lib/compare-models.ts` (not `"use server"`): `compareTransactionModel(user, transactionId, model)` → the provider that serves `model` must have an API key; loads files via `getFilesByTransactionId`, builds the prompt/schema with `buildAnalyzePrompt`, calls `analyzeTransaction` with an `LLMConfig` overriding the model, `recordAiCall(kind: "compare")`, returns `{ output, usage, costMicroUsd, model }`; pure `compareSummary(saved, output)` in `lib/ai-usage/compare.ts` lines up merchant, date, total, currency, item count, items-vs-total status (via `reconcileItems`) and lists differing fields
  - model list for the picker: `COMPARE_MODELS` per provider in `ai/llm-defaults.ts` (Anthropic ids from the `claude-api` skill; OpenAI: the current default only), only providers with a key are offered
- **budget** (`lib/budget/budget.ts`):
  - settings `budget_monthly` (cents, integer string) and `budget_sub_categories` (JSON `{ subCategory: cents }`, keys must be in `SUB_CATEGORIES`, values > 0)
  - `parseBudget(settings)` → `{ monthly: number | null, bySubCategory: Partial<Record<SubCategory, number>> }`, garbage dropped
  - `monthPace(spentCents, budgetCents, today)` → `{ spent, budget, left, fractionOfMonth, expectedByToday, projectedMonthEnd, status: "under" | "on-pace" | "over-pace" | "over" }` using Auckland calendar days (month via `aucklandMonth`)
  - the dashboard widget loads `getProductItemRows` only when a sub-category budget exists (sub-category spend needs item rows)
  - `budgetByMonth(months, budget)` marks months over budget for the chart
- **health checks** (`lib/health/checks.ts`), each `{ id, title, count, level: "problem" | "info", href, details? }`:
  - problems: `mismatch` (items don't add up, `/transactions?itemsCheck=mismatch`), `orphan-files` (reuses `orphanFileIds` from `lib/files/hash-holder.ts` with its 10-minute grace, listed with links to their preview), `odd-dates` (issuedAt in the future or more than 3 years old relative to the transaction's `createdAt`, via new pure `isFutureDay` / `isTooOld` predicates exported from `lib/dates/check-issued-at.ts`; swaps are not flagged here; listed with links), `unsorted-waiting` (files in Unsorted older than 7 days, `/unsorted`)
  - info: `small-gap` (`itemsCheck=small`, the filter learns `small`), `merchant-variants` (store groups with more than one spelling, each spelling linking to `/transactions?search=<spelling>`), `duplicates` (rules + stored AI suggestion count, `/items#possible-duplicates`), `other-items` (items in sub-category `other`, count), `missing-unit-price` (items with no unit price that have a total and quantity, link to Settings → Backups rebuild)
  - `healthProblemCount(checks)` = sum of `problem` counts; the sidebar uses `getHealthProblemCount(userId)`, which runs only the problem checks (item sums, orphan query, date scan, unsorted count) with `Promise.all`; the layout wraps it in try/catch, so a failure logs and hides the badge instead of breaking every page

## What Goes Where
- **Implementation Steps** (`[ ]` checkboxes): code, migration, tests and docs in this repo
- **Post-Completion** (no checkboxes): deploy to the box, live UI checks, entering prices for OpenAI models if used, setting the budget

## Implementation Steps

### Task 1: ai_usage table and model

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/<timestamp>_ai_usage/migration.sql`
- Create: `models/ai-usage.ts`

- [x] add `AiUsage` per Technical Details with the relation on `User`
- [x] write the migration (create table, index, FK cascade) and check it without a database: `git show HEAD:prisma/schema.prisma > <scratch>/old.prisma`, then `npx prisma migrate diff --from-schema-datamodel <scratch>/old.prisma --to-schema-datamodel prisma/schema.prisma --script` must match the hand-written SQL; `npx prisma validate`
- [x] `models/ai-usage.ts`: `createAiUsage(row)`, `getAiUsage(userId, from?)` (newest first)
- [x] write tests for any pure helper added here (row validation/clamping of negative or NaN token counts)
- [x] run `npx prisma generate`, `npm test`, `npx tsc --noEmit` - must pass before task 2

### Task 2: Usage breakdown from both providers

**Files:**
- Create: `ai/usage.ts`
- Create: `ai/usage.test.ts`
- Modify: `ai/analyze.ts`
- Modify: `ai/anthropic.ts`
- Modify: `ai/group-products.ts`
- Modify: `ai/group-products.test.ts`
- ➕ Create: `ai/anthropic.test.ts`, `ai/analyze.test.ts` (mocked SDK clients for the failure-with-usage paths)

- [x] `AiUsageBreakdown` type, `anthropicUsage`, `openaiUsage`, `emptyUsage`, `totalTokens(usage)` (input + cache read + cache write + output)
- [x] `AnalysisResult` gains `usage`; `tokensUsed = totalTokens(usage)`; both providers fill it
- [x] refusal, `max_tokens`, no text output and JSON parse errors (Anthropic and OpenAI) return `{ success: false, error, data: { output: {}, tokensUsed, usage, model } }`
- [x] `ProductGroupsResult` carries `usage` and `model` on success and failure; update the `group-products` test fixtures
- [x] write tests: full Anthropic usage, missing cache fields, OpenAI with and without `input_tokens_details`, null/undefined usage, `totalTokens` includes cache tokens
- [x] write tests: refusal and max_tokens results carry usage (mocked client), group failure carries usage
- [x] run tests - must pass before task 3

### Task 3: Prices and cost

**Files:**
- Create: `ai/pricing.ts`
- Create: `ai/pricing.test.ts`

- [x] load the `claude-api` skill and fill `MODEL_PRICES` for the current Anthropic models (Opus, Sonnet, Haiku of the 5 family at least) with input, output, cache read and cache write prices
- [x] `priceFor(model, overrides)`, `costMicroUsd(usage, price)`, `parsePriceOverrides(value)`
- [x] write tests: exact match, dated id match for both `-YYYYMMDD` and `-YYYY-MM-DD`, override wins, unknown model → null, cost rounding, cache tokens priced separately, garbage overrides dropped
- [x] run tests - must pass before task 4

### Task 4: Record every AI call

**Files:**
- Modify: `lib/analyze-file.ts`
- Modify: `lib/reextract-items.ts`
- Modify: `app/(app)/items/actions.ts`
- Create: `lib/ai-usage/record.ts`
- Create: `lib/ai-usage/record.test.ts`

- [x] pure `usageRow(userId, kind, provider, result, price)` in `lib/ai-usage/record.ts` builds the row (ok flag, model fallback to the requested model, cost or null)
- [x] `recordAiCall(userId, kind, provider, result)` (exported from `lib/analyze-file.ts` or a new non-`"use server"` module): debits tokens as `debitTokens` did, reads `ai_model_prices`, writes the row; never throws (logs), like `debitTokens`
- [x] replace the three `debitTokens` call sites with `recordAiCall` and the right kind; remove `debitTokens` when unused
- [x] ➕ failed results now carry `data` (Task 2): check every reader of an AI result (`lib/analyze-file.ts`, `lib/reextract-items.ts`, `app/(app)/items/actions.ts`, `lib/items/ai-groups.ts`, components reading analysis results) branches on `success`, never on `data` being present, so a failure never saves `output: {}`; add a test where one is pure
- [x] write tests for `usageRow`: success, failure with usage, failure without usage (no row), unknown price, fallback model id
- [x] run tests - must pass before task 5

### Task 5: Anthropic prompt caching

**Files:**
- Modify: `ai/anthropic.ts`
- Create: `ai/anthropic-request.ts`
- Create: `ai/anthropic-request.test.ts`

- [x] pure `buildAnthropicMessages(prompt, attachments, { cache })` returning `{ system?, messages }`: with `cache: true` and attachments, the prompt goes into a `system` block with `cache_control: { type: "ephemeral" }` and the user message holds the images; otherwise today's shape
- [x] thread a `cache` option from `analyzeTransaction` (via `LLMConfig` or an argument) so only kind `analyze` sets it; re-extract and compare do not
- [x] check the `claude-api` skill for the minimum cacheable length of the models in `MODEL_PRICES` and log the measured prompt size as a [decision]; log a [decision] accepting the 3 parallel cache writes at the start of Analyze all
- [x] write tests: cached image request shape (system first, cache_control set, images only in user content), uncached shape unchanged (no `cache_control` for re-extract and compare), text-only shape unchanged, multiple images order kept
- [x] run tests - must pass before task 6

### Task 6: AI usage on Settings → LLM and /insights

**Files:**
- Create: `lib/ai-usage/summary.ts`
- Create: `lib/ai-usage/summary.test.ts`
- Modify: `app/(app)/settings/llm/page.tsx`
- Create: `components/settings/ai-usage-card.tsx`
- Create: `components/settings/ai-prices-form.tsx`
- Modify: `app/(app)/settings/actions.ts`
- Modify: `app/(app)/insights/page.tsx`
- ➕ Create: `lib/ai-usage/price-form.ts`, `lib/ai-usage/price-form.test.ts` (pure price form parser and model list)

- [x] `usageByMonth`, `usageByKind`, `costPerAnalysis` per Technical Details, months via `aucklandMonth`
- [x] Settings → LLM: this month and last 6 months (calls, tokens, cost in US$, cache read share), this month's cost split by kind, cost per analysis per model, a note when calls have no price
- [x] price override form per model seen in usage or in `MODEL_PRICES` (blank = use the built-in price); saved to `ai_model_prices`
- [x] `/insights`: one tile "AI cost" for the selected range
- [x] write tests: Auckland month boundary, calls without price counted separately, per-kind totals, per-model averages exclude failed calls
- [x] run tests and `npm run lint` - must pass before task 7

### Task 7: Compare models on a saved receipt

**Files:**
- Modify: `ai/llm-defaults.ts`
- Modify: `lib/analyze-file.ts` (extract `buildAnalyzePrompt`)
- Create: `lib/compare-models.ts`
- Create: `lib/ai-usage/compare.ts`
- Create: `lib/ai-usage/compare.test.ts`
- Modify: `app/(app)/transactions/actions.ts`
- Create: `components/transactions/compare-models.tsx`
- Modify: `components/transactions/edit.tsx`
- ➕ Modify: `ai/llm-config.ts` (`providerApiKey`, `providersWithApiKey`), `app/(app)/transactions/[transactionId]/page.tsx` (passes the model options), `lib/analyze-file.test.ts`
- ➕ Create: `ai/llm-defaults.test.ts`, `lib/compare-models.test.ts` (mocked: only the compare row is written, no debit, no cache)

- [x] `COMPARE_MODELS` per provider; picker offers only providers with an API key
- [x] extract `buildAnalyzePrompt` from `analyzeUnsortedFile` and use it there and in compare (no behaviour change for Analyze)
- [x] `compareTransactionModel` and `compareModelAction(transactionId, model)` (validates the model against `COMPARE_MODELS`); nothing but the usage row is written
- [x] `compareSummary(saved, output)`: merchant, date, total, currency, item count, items-vs-total status, differing fields
- [x] `CompareModels` component next to re-extract on the transaction page: pick model, confirm (it costs one call), show saved vs model side by side with the call's tokens and cost
- [x] write tests for `compareSummary`: identical, differing fields, missing output fields, major units vs cents handled once, items-vs-total status
- [x] run tests - must pass before task 8

### Task 8: ai_usage in the in-app backup and restore

**Files:**
- Modify: `models/backups.ts` (one `MODEL_BACKUP` entry; export, cleanup and restore all read it)
- Modify: `lib/backups/rows.ts` (`ARCHIVED_FIELD_TYPES.ai_usage = { createdAt: "date", costMicroUsd: "int" }` and any other typed columns)
- Modify: `lib/backups/rows.test.ts`, `lib/backups/metadata.test.ts`

- [x] export `ai_usage` rows; restore them when present; an archive without them restores as before and is not flagged partial (the table is not in `CORE_BACKUP_TABLES`)
- [x] malformed rows count as failed and make the restore partial, like every other table
- [x] write tests: row round trip with typed fields, old archive without the table not partial, new archive lists it in `metadata.models`
- [x] run tests - must pass before task 9
- ➕ row mapping and validation live in the pure `lib/ai-usage/backup-rows.ts` (+ test), so they are tested without the database

### Task 9: Budget settings

**Files:**
- Create: `lib/budget/budget.ts`
- Create: `lib/budget/budget.test.ts`
- Create: `app/(app)/settings/budget/page.tsx`
- Create: `components/settings/budget-form.tsx`
- Modify: `app/(app)/settings/actions.ts`
- Modify: `app/(app)/settings/layout.tsx` (`settingsCategories`)

- [x] `parseBudget`, `formatBudgetForSettings` (cents ↔ the two settings)
- [x] Settings → Budget: monthly amount in the default currency, plus one optional amount per sub-category (only the list values, discount/fees/other excluded); blank removes it; validation errors shown inline
- [x] write tests: parse valid, garbage, unknown sub-category keys, zero/negative dropped, round trip
- [x] run tests - must pass before task 10

### Task 10: Budget on the dashboard and /insights

**Files:**
- Modify: `lib/budget/budget.ts`
- Modify: `lib/budget/budget.test.ts`
- Modify: `components/dashboard/month-spend-widget.tsx`
- Modify: `app/(app)/dashboard/page.tsx`
- Modify: `components/insights/month-chart.tsx`
- Modify: `components/insights/bar-list.tsx`
- Modify: `app/(app)/insights/page.tsx`

- [x] `monthPace`, `budgetByMonth`, and a sub-category version of the pace for the current month (months via `aucklandMonth`)
- [x] the dashboard widget loads `getProductItemRows` only when a sub-category budget exists
- [x] dashboard card: spent / budget bar with a pace marker, "$X left", projected month end, status colour; per-sub-category rows only for sub-categories with a budget; nothing new when no budget is set
- [x] `/insights`: dashed budget line on the month chart, over-budget months marked; sub-category bars show the monthly budget marker when the range is a single month
- [x] write tests: pace on day 1, mid-month, last day, Auckland day boundary, over budget, projection with zero spend, months marked over budget
- [x] run tests and `npm run lint` - must pass before task 11

### Task 11: Health checks

**Files:**
- Create: `lib/health/checks.ts`
- Create: `lib/health/checks.test.ts`
- Modify: `lib/items/reconcile.ts` (export a `smallGapTransactionIds` or a status filter if needed)
- Modify: `models/transactions.ts`, `hooks/use-transaction-filters.tsx`, `components/transactions/filters.tsx`, `app/(app)/transactions/page.tsx` (`itemsCheck=small`: type, value guard, hook, empty states)
- Modify: `lib/dates/check-issued-at.ts` and its test (export pure `isFutureDay` / `isTooOld`)
- Create: `models/health.ts`

- [x] pure check builders per Technical Details, plus `healthProblemCount`
- [x] `models/health.ts`: `getHealthChecks(userId)` (all checks) and `getHealthProblemCount(userId)` (problem checks only, cheap queries in `Promise.all`); orphans via `orphanFileIds` from `lib/files/hash-holder.ts`
- [x] `itemsCheck=small` in the transactions filter
- [x] write tests for each check builder: none found, some found, orphans reuse `orphanFileIds` (10-minute grace respected), odd dates (future, old, swap not flagged here), merchant variants via `storeGroups`, unsorted age threshold, problem count ignores info; `isFutureDay` / `isTooOld` against a `createdAt` reference
- [x] run tests - must pass before task 12
- [x] ➕ Rebuild item data fills a null unit price from total and quantity (legacy items default to quantity 1), so the missing-unit-price card's link to the rebuild actually fixes it

### Task 12: Health page and sidebar count

**Files:**
- Create: `app/(app)/health/page.tsx`
- Create: `app/(app)/health/loading.tsx`
- Create: `components/health/check-card.tsx`
- Modify: `app/(app)/layout.tsx`
- Modify: `components/sidebar/sidebar.tsx`
- Modify: `components/sidebar/mobile-menu.tsx`
- Modify: `app/(app)/items/page.tsx` (anchor `id="possible-duplicates"` if missing)
- ➕ anchor lives on the `<details>` in `components/items/merge-suggestions.tsx`, which opens itself when the URL hash names it; pure helpers in `lib/health/view.ts` (+ test); `app/(app)/health/layout.tsx` for the page padding

- [x] `/health`: problems first, then info; each card shows the count, a one-line explanation, the fix link and up to 10 detail rows; an all-clear state
- [x] layout passes `getHealthProblemCount` to the sidebar like `unsortedFilesCount`, wrapped in try/catch (failure → logged, badge hidden); "Data health" entry with the count badge (hidden at 0 or null)
- [x] write tests for any pure formatting helper added
- [x] run tests and `npm run lint` - must pass before task 13

### Task 13: Verify acceptance criteria
- [x] AI usage: every call site records a row (code path + tests); cost uses the price list and overrides; Settings → LLM and `/insights` read the table
- ➕ call-site tests for Analyze (`lib/analyze-file.test.ts`) and re-extract (`lib/reextract-items.test.ts`); Ask AI lives in an `app/` action outside the Vitest include, checked by reading the code
- [x] prompt caching request shape verified by tests; compare models writes nothing but usage
- [x] budget: dashboard and `/insights` behave with and without a budget (code paths + `lib/budget` tests; live check after deploy)
- [x] health: run the check builders against read-only aggregates from the box (SELECT only) and compare counts with the 2026-12-05 numbers (14 mismatched, 3 orphan files, merchant variants)
- [x] run full suite: `npm test`, `npm run typecheck:test`, `npx tsc --noEmit`, `npm run lint`
- [x] every new pure module under `lib/**` and `ai/**` has a `*.test.ts` beside it

### Task 14: [Final] Update documentation
- [x] README.md: data health page, AI usage and cost, prompt caching, compare models, budget
- [x] CLAUDE.md: AI calls go through `recordAiCall`; prices come from `ai/pricing.ts` (filled from the `claude-api` skill) plus the `ai_model_prices` override
- [x] move this plan to docs/plans/completed/ (done by the orchestrator after review)

## Post-Completion
*Items requiring manual intervention or external systems - no checkboxes, informational only*

**Deploy:**
- bundle-deploy to the box as before; the app start runs the `ai_usage` migration; check the build hash
- run one "Analyze all" batch of 5+ files and confirm cache reads appear in Settings → LLM from the 4th call on (the first 3 run in parallel and each writes the cache)

**Manual verification:**
- Settings → Budget: set the monthly amount and a couple of sub-category amounts; check the dashboard card and `/insights`
- `/health`: counts match the known problems; links land on the right filtered views
- compare one receipt against a cheaper model and decide whether to switch the default in Settings → LLM
- if OpenAI is used, enter its prices in Settings → LLM
