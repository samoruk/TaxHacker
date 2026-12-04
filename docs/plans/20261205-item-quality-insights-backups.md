# Item data quality, spend insights and laptop backup pull

## Overview
- five features chosen from the 2026-12-05 brainstorm, for a single-user grocery-receipt setup (Auckland, NZ) on `me-mods`
- they fix the line-item data that price history, repeat buys and any spend view rely on, add a spend view built on it, and close the one data-safety gap left (all backups sit on the same box as the data)
- features:
  1. **items-vs-total check**: flag receipts whose line items do not add up to the total, list them, and re-extract a receipt's items with the AI on demand (accept or discard)
  2. **fixed sub-category list**: a code constant sent to the AI as an enum, every save normalised through a synonym map, existing rows remapped by "Rebuild item data"
  3. **product merge suggestions**: rules-based "possible duplicates" on the Items page with one-click merge; known product names in the analysis prompt; an on-demand AI grouping pass over existing names
  4. **spend insights**: a new `/insights` page (month, sub-category, store, basket, price change on repeat buys) and a small "this month" card on the dashboard
  5. **laptop backup pull**: a Windows scheduled task pulls each daily box backup over ssh, verifies it file by file and keeps it restorable; the sidebar shows the age of the last box backup and the last laptop copy
- evidence (live DB, 2026-12-05): 14 of 43 receipts have items off the total by > $1 (8 short by 22% on average); 38 free-text sub-categories with synonyms; 255 of 344 product names seen once, 303 at one store only; every transaction is `food`/`personal`, so category views say nothing; backups only in `~/taxhacker-backups` on the box

## Context (from discovery)
- files/components involved:
  - AI: `ai/schema.ts` (item schema, private `transactionItemsSchema(description)`, `PACK_UNITS` enum pattern), `ai/prompt.ts` (`buildLLMPrompt`), `ai/analyze.ts` (`analyzeTransaction`, needs ≥ 1 attachment), `ai/anthropic.ts` (fallback beta setup, `response.usage`), `lib/analyze-file.ts` (`analyzeUnsortedFile`, private `debitTokens`, unreviewed files only), `models/defaults.ts` (the `items` field prompt)
  - items: `lib/items/{parse,enrich,aggregate,repeat,rebuild,backup-rows}.ts`, `models/transaction-items.ts` (`getProductItemRows`, `renameProduct` which merges when the target name exists, `rebuildItemData`, private `lockItemData`), `app/(app)/items/{page.tsx,actions.ts,[productKey]/page.tsx}`, `components/items/*`
  - transactions: `models/transactions.ts` (`TransactionFilters`, `getTransactions`, `updateTransaction`), `hooks/use-transaction-filters.tsx` (`filterKeys`, `filtersToSearchParams`, `isFiltered`), `app/(app)/transactions/{actions.ts,page.tsx,[transactionId]/page.tsx}`, `components/transactions/{filters.tsx,edit.tsx,transaction-items-table.tsx}` (items render inside `edit.tsx`), `components/unsorted/analyze-form.tsx` (`sanitizeItems`), `forms/transaction-items.ts` (`ITEM_TEXT_LIMITS`, item form schema), `models/files.ts` (`getFilesByTransactionId`)
  - restore: `models/backups.ts` creates item rows through `itemsFromBackupRows` with no enrich step, then calls `rebuildItemData` (`app/(app)/settings/backups/actions.ts`)
  - dashboard and shell: `app/(app)/dashboard/page.tsx`, `components/dashboard/*`, `app/(app)/layout.tsx` (passes `unsortedFilesCount` to the sidebar), `components/sidebar/{sidebar.tsx,mobile-menu.tsx}` (build hash read from `NEXT_PUBLIC_GIT_COMMIT` inside the sidebar)
  - settings: `app/(app)/settings/backups/{page.tsx,actions.ts}` (`rebuildItemDataAction`, one `useActionState`), `models/settings.ts`
  - box: `deploy/box/{backup.sh,restore.sh,taxhacker-backup.timer,README.md}` (03:00 daily, `$ROOT/daily/YYYY-MM-DD`, `INFO`, `MANIFEST.sha256` excluding `data/` but listing `./images/*`, `data/` hardlinked to the previous day, images hardlinked from `$ROOT/images`; `restore.sh` runs `sha256sum -c` and `rsync --delete` of `data/`), `docker-compose*.yml` (`./data:/app/data`, `UPLOAD_PATH=/app/data/uploads`)
- related patterns found:
  - tested logic in pure modules under `lib/**` and `ai/**` with `*.test.ts` beside them; models and actions stay thin
  - actions return `ActionState` `{success, data, error}`; modules that trust a `user` argument are not `"use server"` (`lib/analyze-file.ts`)
  - `enrichItems` runs on create/update saves (analysis and edits); restored rows are normalised only by the rebuild that follows a restore
  - item-data writes take the per-user advisory lock (`lockItemData`) and lock transaction rows
  - unsure-field flags already render in the analyze form; the duplicate modal shows a pattern for side-by-side compare
- dependencies identified:
  - no chart library in `package.json`: charts are inline SVG / CSS bars (load the `dataviz` skill before writing chart code)
  - `updateTransaction` rebuilds `extra` from the passed data only, so an items-only call would drop other extra fields (`vat`): re-extract needs its own write
  - `renameProduct` silently renames (`merged:false`) when the target name no longer exists, so a stale merge suggestion needs a guard
  - product keys can contain `|`
  - laptop: pwsh 7.6, Windows OpenSSH, `%SystemRoot%\System32\tar.exe`; ssh to `192.168.42.190` already works
  - another session finished the shrink-images plan in this tree; this plan starts after it is committed and moved to `completed/`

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
- maintain backward compatibility (old backups restore, old free-text sub-categories still load)

## Testing Strategy
- **unit tests**: Vitest for every pure module (`npm test`), `npm run typecheck:test`, `npx tsc --noEmit`, `npm run lint`
- **e2e tests**: none in the project; UI tasks end with a manual check in `npm run dev` recorded in the task
- **box script**: `bash -n`, shellcheck if installed, one failing run with `DB_CONTAINER=bogus`, one normal run
- **laptop script**: `-WhatIf` (also over fabricated day folders for retention), one real pull, a corruption check, and a verify-only `restore.sh` run of an assembled day on the box

## Progress Tracking
- mark completed items with `[x]` immediately when done
- add newly discovered tasks with ➕ prefix
- document issues/blockers with ⚠️ prefix
- update plan if implementation deviates from original scope
- keep plan in sync with actual work done

## Solution Overview
- **sub-categories first**: every later feature groups or filters by sub-category, so the list and the remap land before reconcile, merges and insights
- **one reconcile function**: `reconcileItems` in `lib/items/reconcile.ts` is the only place that decides ok / small / mismatch; the analyze form, the transaction page and the list filter all call it
- **re-extract never auto-saves**: the AI result is shown beside the current items with both sums against the receipt total; Accept replaces the items through a dedicated model function that keeps the rest of `extra`
- **merges reuse `renameProduct`** with a "target must exist" guard, so locking, legacy `extra.items` rewriting and the merged flag come for free and a stale suggestion fails instead of renaming
- **AI help for names is suggest-only**: known names in the analysis prompt bias new receipts toward existing names; the AI grouping pass only adds suggestions to the same list, never renames by itself; it goes through a shared text-only provider call in `ai/analyze.ts`
- **insights are read-only aggregates** computed in a pure module from rows the page loads; no new tables; sub-category spend includes a "not itemised" bucket so it adds up to receipt totals
- **backups**: the box keeps doing the 03:00 backup and writes a status file; a laptop scheduled task pulls the newest finished day, verifies every file by sha256, hardlinks unchanged uploads to the previous pulled day, keeps its own retention, can assemble a restorable folder for `restore.sh`, and reports back by writing a status file on the box; the app only reads `data/backup-status/`

## Technical Details
- **sub-category list** (`lib/items/sub-categories.ts`):
  - `SUB_CATEGORIES = ["fresh produce", "meat & seafood", "dairy & eggs", "bakery", "deli", "pantry", "frozen", "snacks & sweets", "drinks", "alcohol", "household", "personal care", "baby", "health", "discount", "fees", "other"] as const`
  - `normalizeSubCategory(value: unknown): SubCategory | null`: trim/lowercase, exact member wins, else synonym map, else `"other"`; empty → `null`
  - synonym map, all 38 live values (2026-12-05):
    - fresh produce ← fresh produce, vegetables
    - dairy & eggs ← dairy
    - meat & seafood ← meat, seafood, fish, protein, proteins
    - pantry ← pantry, grocery, baking, nuts, canned goods, canned fish, breakfast, oils, cooking oil, broth, grains, condiments, dry goods
    - snacks & sweets ← snacks, confectionery, desserts
    - drinks ← drinks, beverage, beverages
    - frozen ← frozen fruit
    - household ← household, cleaning supplies
    - baby ← baby care
    - bakery ← bakery; deli ← deli; alcohol ← alcohol; personal care ← personal care; discount ← discount
    - other ← other, others
  - ⚠️ "protein/proteins" may mean tofu/eggs; the rebuild preview (Task 2) shows from → to counts before anything is written
  - the `extra.items` mirror of transactions that have item rows keeps the old free text after the remap; harmless, rows win (`edit.tsx`)
- **reconcile** (`lib/items/reconcile.ts`):
  - `reconcileItems(totalCents: number | null, itemTotals: (number | null)[]): { status: "ok" | "small" | "mismatch" | "no-items" | "unknown"; itemsSum: number; gap: number }`
  - `gap = itemsSum - total`; ok when `|gap| ≤ 2` cents, small when `≤ 100`, mismatch above; `unknown` when total is null or any item total is null; discount lines are negative and count as is
- **re-extract**:
  - export `transactionItemsSchema` from `ai/schema.ts`; `itemsOnlySchema(itemsPrompt)` wraps it as `{ items }`, with the description taken from the user's `items` field prompt (as in the full schema)
  - `buildItemsOnlyPrompt(itemsPrompt, totalCents, currencyCode, knownProducts)` in `ai/prompt.ts`
  - `debitTokens` moves out of `lib/analyze-file.ts` into an exported helper (same file, exported) so re-extract and the AI grouping pass reuse it
  - `sanitizeItems` moves from `components/unsorted/analyze-form.tsx` to `lib/items/sanitize.ts`; both the form and re-extract use it before the item form schema checks length limits
  - `lib/reextract-items.ts` (not `"use server"`): `reextractTransactionItems(user, transactionId)` loads the transaction, its files with `getFilesByTransactionId`, attachments with `loadAttachmentsForAI`, calls `analyzeTransaction`, debits tokens, returns `{ items, reconcile }` without writing
  - `models/transaction-items.ts`: `replaceTransactionItems(userId, transactionId, items)` under `lockItemData` + row lock: delete/create relation rows from `enrichItems`, `extra` via pure `mergeExtraItems` (keeps every other key)
  - actions in `app/(app)/transactions/actions.ts`: `reextractItemsAction(transactionId)`, `replaceItemsAction(transactionId, items)`
- **list filter**: `TransactionFilters.itemsCheck?: "mismatch"`; `getItemSums(userId)` in the model (Prisma `groupBy` on `transactionId`, `_sum.total`, `_count`, plus a null-total count) → `mismatchedTransactionIds(transactions, sums)` pure in `lib/items/reconcile.ts` → `getTransactions` adds `id: { in: ids }`; `hooks/use-transaction-filters.tsx` learns `itemsCheck`
- **merge suggestions** (`lib/items/similar.ts`):
  - input: `ProductSummary[]` plus per-product dominant sub-category and pack; `ProductItemRow` gains `subCategory`
  - pair when: same sub-category (or one is null), packs compatible (same `packUnit`, sizes equal or one unknown), and name tokens (lowercase, stop-words and pack tokens removed) have Jaccard ≥ 0.6 or one token set contains the other
  - output: `{ a: key, b: key, score, reason }[]`, best first, each key in at most 5 pairs; suggested direction = keep the name bought more often
  - dismissed pairs: setting `item_merge_dismissed`, a JSON array of sorted `[keyA, keyB]` tuples, parsed by a pure `parseDismissed`
  - merge: `mergeProductsAction(fromKey, intoKey)` → `renameProduct` with a `requireExisting` flag that `planRename` checks; a missing target aborts with "product no longer exists"
- **AI names**:
  - `knownProductsSentence(names: string[])` in `ai/prompt.ts`: up to 300 names, most recently bought first, appended to the analysis and items-only prompts: reuse a listed name when the line is the same product, pack size goes in `packSize`
  - `analyzeText(prompt, schema, llmConfig)` in `ai/analyze.ts`: a text-only structured call that shares the provider plumbing (fallback beta, error mapping) with `analyzeTransaction`
  - `ai/group-products.ts`: builds the grouping prompt and schema `{ groups: { canonical: string; members: string[] }[] }` and calls `analyzeText`
  - `lib/items/ai-groups.ts` pure: validates members against existing names, turns groups into pairs with `reason: "AI"`, drops dismissed pairs; result kept in setting `item_merge_ai_suggestions` with `createdAt` and token count
- **insights** (`lib/insights/spend.ts`), all amounts cents in the default currency, `type === "expense"` only, other currencies listed separately and left out of totals:
  - `spendByMonth(transactions)` (Auckland calendar month of `issuedAt`)
  - `spendBySubCategory(transactions, items)`: item totals per sub-category with discount lines netted into the `discount` bucket, plus a `not itemised` bucket per receipt of `total − Σ item totals` (positive or negative), so the buckets add up to receipt spend
  - `spendByStore(transactions)` (via `storeGroups`), `basketStats(transactions)` (receipts, mean, median per month), `priceChanges(rows)` (products with ≥ 2 priced purchases on different days: first vs last price per base unit, % change; median and top 5 up/down)
  - `/insights?from=YYYY-MM&to=YYYY-MM`, default all months with data
- **backup status** (folder `data/backup-status/` = `path.join(path.dirname(FILE_UPLOAD_PATH), "backup-status")`, outside uploads so the app export never includes it):
  - box writes `box.json` `{ "day", "finishedAt", "ok", "warnings", "lastOkDay" }` from one `EXIT` trap that sets `ok` from the exit code (tmp + mv); `backup.sh` rsync and `restore.sh` rsyncs exclude `/backup-status/`
  - laptop writes `laptop.json` `{ "day", "pulledAt", "ok", "host" }` over ssh after a pull
  - `lib/backups/status.ts` pure: `parseBackupStatus(json)`, `backupAge(status, now)` → `{ label: "3 h", level: "ok" | "warn" | "bad" }` (box: age from `lastOkDay`, warn > 30 h, bad > 54 h or last run `ok:false`; laptop: warn > 3 days, bad > 8 days, `ok:false` or missing)
- **laptop pull** (`deploy/laptop/pull-backup.ps1`, pwsh 7, `$PSNativeCommandUseErrorActionPreference = $true`, ssh/scp with `-o BatchMode=yes -o ConnectTimeout=10`):
  - lists finished days on the box (`find $ROOT/daily -maxdepth 1 -name '????-??-??'`), picks the newest not yet on the laptop
  - fetches the day's file list with sha256 over ssh: `MANIFEST.sha256` for top-level files and `cd $ROOT/daily/<day> && find data -type f -print0 | sort -z | xargs -0 sha256sum` for uploads
  - into `<dest>\.<day>.partial`: uploads whose path + hash match the previous pulled day become hardlinks (`New-Item -ItemType HardLink`); the rest stream as `ssh … tar -C $ROOT/daily/<day> -cf - -T - | & "$env:SystemRoot\System32\tar.exe" -xf -` with the list on stdin; images are copied with `scp` into `<dest>\images\` only when the file name is new and checked against their MANIFEST lines once, when first copied
  - verifies every file of the day with `Get-FileHash` against the fetched list; renames `.partial` → `<day>` only when all match
  - retention: last 14 days plus the first day of each of the last 12 months; image files no kept day references are deleted
  - `-Assemble <day> -To <dir>` copies a pulled day plus the image tarballs its MANIFEST references into `<dir>\images\`, giving a folder `restore.sh` accepts (`bash restore.sh <dir>`; the exec bit is lost on Windows)
  - destination default `D:\backups\taxhacker` (parameter), ACL restricted to the user with `icacls` on first run (it holds `.env` and `db.dump`); `deploy/laptop/register-task.ps1` registers a daily 09:00 task, "run only when user is logged on" (ssh key and agent available), StartWhenAvailable, log to `<dest>\pull.log`

## What Goes Where
- **Implementation Steps** (`[ ]` checkboxes): code, tests, scripts and docs in this repo
- **Post-Completion** (no checkboxes): deploy to the box, the one-off rebuild and re-extract runs, registering the laptop task

## Implementation Steps

### Task 1: Fixed sub-category list and normalisation on save

**Files:**
- Create: `lib/items/sub-categories.ts`
- Create: `lib/items/sub-categories.test.ts`
- Modify: `lib/items/enrich.ts`
- Modify: `lib/items/enrich.test.ts`
- Modify: `ai/schema.ts`
- Modify: `ai/schema.test.ts`
- Modify: `ai/prompt.ts`
- Modify: `ai/prompt.test.ts`

- [x] create `SUB_CATEGORIES`, `SubCategory`, the synonym map and `normalizeSubCategory` in `lib/items/sub-categories.ts`
- [x] `enrichItem` normalises `subCategory` through `normalizeSubCategory`, so analysis results and edits store list values (restores are covered by Task 2's rebuild)
- [x] item schema in `ai/schema.ts`: `subCategory` becomes `{ type: "string", enum: [...SUB_CATEGORIES] }` with a description (discounts and fees as their own lines)
- [x] `buildLLMPrompt` adds one sentence: list every line including discounts (negative total, subCategory discount) and fees, so items add up to the total
- [x] write tests: each of the 38 live values maps as listed in Technical Details, member passthrough, unknown → other, empty → null, case/space handling
- [x] write tests: enrich normalises sub-category; schema enum equals `SUB_CATEGORIES`; prompt contains the reconcile sentence
- [x] run `npm test`, `npm run typecheck:test`, `npx tsc --noEmit` - must pass before task 2

### Task 2: Remap existing sub-categories in "Rebuild item data", with a preview

**Files:**
- Modify: `lib/items/rebuild.ts`
- Modify: `lib/items/rebuild.test.ts`
- Modify: `models/transaction-items.ts`
- Modify: `app/(app)/settings/backups/actions.ts` (`rebuildItemDataAction`; the restore path also calls `rebuildItemData`, so restored old backups get remapped too)
- Modify: `app/(app)/settings/backups/page.tsx`

- [x] pure `planSubCategoryRemap(distinctValues: { value, count }[])` in `lib/items/rebuild.ts` → `{ from, to, count }[]` for values that change
- [x] read-only `previewItemRebuild(userId)` in the model (distinct sub-categories with counts, no file hashing, no writes); `rebuildItemData` applies the remap with one `updateMany({ where: { subCategory: from, transaction: { userId } } })` per changed value under the existing lock and reports the counts in `ItemRebuildResult`/`rebuildCounters`
- [x] `previewItemRebuildAction` with its own `useActionState` on the backups page: shows from → to counts before the user runs the rebuild
- [x] write tests: remap plan only lists changed values, counts carried, null stays out, second run plans nothing; `rebuildCounters` includes the remap count
- [x] run tests - must pass before task 3

### Task 3: Items-vs-total check in review and on the transaction

**Files:**
- Create: `lib/items/reconcile.ts`
- Create: `lib/items/reconcile.test.ts`
- Create: `components/transactions/items-check.tsx`
- Modify: `components/unsorted/analyze-form.tsx`
- Modify: `components/transactions/edit.tsx`
- Modify: `components/transactions/transaction-items-table.tsx` (exports `formatItemAmount` for the check line)

- [x] create `reconcileItems` in `lib/items/reconcile.ts`
- [x] `ItemsCheck` component: one line "Items add up to $X, receipt total $Y, $Z missing/over" styled like the unsure-field flags; hidden for ok and no-items
- [x] analyze form computes the check from the form's current total and items (major units → cents once) and shows it above the items table
- [x] `edit.tsx` shows the same check above its items (the transaction page renders items there)
- [x] write tests for `reconcileItems`: exact, 2-cent rounding, small, mismatch both directions, discount lines, null total, null item total, no items
- [x] run tests, then check in `npm run dev`: analyze form and transaction page show the line - must pass before task 4 (tests passed; dev check skipped - no local database/dev server)

### Task 4: "Items don't add up" list filter

**Files:**
- Modify: `lib/items/reconcile.ts`
- Modify: `lib/items/reconcile.test.ts`
- Modify: `models/transaction-items.ts`
- Modify: `models/transactions.ts`
- Modify: `hooks/use-transaction-filters.tsx`
- Modify: `components/transactions/filters.tsx`
- Modify: `app/(app)/transactions/page.tsx`

- [x] `mismatchedTransactionIds(transactions, sums)` in `lib/items/reconcile.ts`; `getItemSums(userId)` in the model
- [x] `itemsCheck` in `TransactionFilters`, `getTransactions` (`id: { in: ids }`), `filterKeys`/`filtersToSearchParams`/`isFiltered`, and an "Items don't add up" option in the filters UI
- [x] write tests for `mismatchedTransactionIds`: missing sums, zero items, null item totals, mixed
- [x] run tests, then check in `npm run dev`: the filter survives reload via the URL and lists the expected receipts - must pass before task 5 (tests passed; dev check skipped - no local database/dev server)

### Task 5: Re-extract a saved receipt's items

**Files:**
- Modify: `ai/schema.ts`
- Modify: `ai/schema.test.ts`
- Modify: `ai/prompt.ts`
- Modify: `ai/prompt.test.ts`
- Modify: `lib/analyze-file.ts`
- Create: `lib/items/sanitize.ts`
- Create: `lib/items/sanitize.test.ts`
- Modify: `components/unsorted/analyze-form.tsx`
- Create: `lib/reextract-items.ts`
- Create: `lib/items/replace.ts`
- Create: `lib/items/replace.test.ts`
- Modify: `models/transaction-items.ts`
- Modify: `app/(app)/transactions/actions.ts`
- Create: `components/transactions/reextract-items.tsx`
- Modify: `components/transactions/edit.tsx`
- Modify: `ai/attachments.ts` (`loadAttachmentsForAI` takes the file fields it reads, so files loaded without `analysis` fit)
- Modify: `models/transactions.ts` (`toItemRow` moved to `lib/items/replace.ts`, shared with `replaceTransactionItems`)

- [x] export `transactionItemsSchema`; add `itemsOnlySchema(itemsPrompt)` and `buildItemsOnlyPrompt(itemsPrompt, totalCents, currencyCode)`
- [x] export `debitTokens` from `lib/analyze-file.ts`
- [x] move `sanitizeItems` to `lib/items/sanitize.ts`; the analyze form imports it
- [x] `reextractTransactionItems(user, transactionId)` in `lib/reextract-items.ts`: ownership check, files via `getFilesByTransactionId`, no-file error, API key check, `analyzeTransaction`, `debitTokens`, `sanitizeItems`, returns items in major units plus `reconcileItems`; never writes items
- [x] pure `mergeExtraItems(extra, items)` in `lib/items/replace.ts`; `replaceTransactionItems` in the model uses it under `lockItemData` and a row lock
- [x] `reextractItemsAction` and `replaceItemsAction` (items sanitised, then validated with the item form schema; ownership enforced in the model)
- [x] `ReextractItems` component in `edit.tsx` (prominent when the check is not ok, a small button otherwise): current vs new items side by side with both sums against the total, Accept / Discard
- [x] write tests: items-only prompt (total, currency, discount sentence), items-only schema shape and description, `sanitizeItems` truncation and junk values, `mergeExtraItems` keeps `vat` and other keys and handles null/array extra
- [x] run tests, then check in `npm run dev` on one mismatched receipt (Discard path and Accept path, `vat` still set after Accept) - must pass before task 6 (tests passed; dev check skipped - no local database/dev server)

### Task 6: Rules-based product merge suggestions

**Files:**
- Create: `lib/items/similar.ts`
- Create: `lib/items/similar.test.ts`
- Modify: `lib/items/aggregate.ts`
- Modify: `lib/items/aggregate.test.ts`
- Modify: `lib/items/repeat.test.ts` (its `row()` builder returns a full `ProductItemRow`)
- Modify: `models/transaction-items.ts`

- [x] `ProductItemRow` gains `subCategory`; `getProductItemRows` selects it; `aggregateProducts` records each product's dominant sub-category and pack
- [x] `suggestMerges(products, dismissed)` and `parseDismissed(value)` in `lib/items/similar.ts` per Technical Details
- [x] write tests: token Jaccard match, containment match, different pack sizes not paired, different sub-categories not paired, unknown pack paired, dismissed pair skipped, max 5 pairs per key, direction keeps the more-bought name
- [x] write tests: `parseDismissed` with garbage, duplicates, unsorted tuples and keys containing `|`
- [x] run tests and `npm run typecheck:test` - must pass before task 7

### Task 7: "Possible duplicates" on the Items page with a safe merge

**Files:**
- Create: `components/items/merge-suggestions.tsx`
- Modify: `app/(app)/items/page.tsx`
- Modify: `app/(app)/items/actions.ts`
- Modify: `lib/items/aggregate.ts` (`planRename` `requireExisting`)
- Modify: `lib/items/aggregate.test.ts`
- Modify: `models/transaction-items.ts` (`renameProduct` passes the flag)
- Modify: `lib/items/similar.ts` (dismiss append helper, `describeSuggestions` view rows)
- Modify: `lib/items/similar.test.ts`

- [x] `planRename` takes `requireExisting`; when the target key has no rows it returns an error; `renameProduct` passes it through
- [x] `mergeProductsAction(fromKey, intoKey)` and `dismissMergeAction(a, b)` (append a sorted tuple to `item_merge_dismissed`)
- [x] Items page computes `suggestMerges` and renders a collapsible "Possible duplicates (N)" list above the products table: both names, packs, stores, times bought, reason; "Merge into A", "Merge into B", "Not the same"
- [x] write tests: `planRename` with `requireExisting` and a missing target errors, with an existing target merges; dismiss append keeps tuples sorted and unique
- [x] run tests, then check in `npm run dev`: merge moves history to the kept name, dismissed pair stays gone after reload, a stale suggestion shows the error - must pass before task 8 (tests passed; dev check skipped - no local database/dev server)

### Task 8: Known product names in the analysis prompts

**Files:**
- Modify: `ai/prompt.ts`
- Modify: `ai/prompt.test.ts`
- Modify: `lib/analyze-file.ts`
- Modify: `lib/reextract-items.ts`
- Modify: `lib/items/aggregate.ts` (`recentProductNames(rows)`: purchase lines newest first)
- Modify: `lib/items/aggregate.test.ts`

- [x] `knownProductsSentence(names)` (≤ 300 names, most recent first, empty → no sentence)
- [x] `analyzeUnsortedFile` and `reextractTransactionItems` pass the user's names from `getProductItemRows`
- [x] write tests: sentence cap, order, dedupe, empty list
- [x] run tests, then one analysis in `npm run dev`: log shows the sentence and input tokens - must pass before task 9 (tests passed; dev analysis skipped - no local database/dev server, no real AI call)

### Task 9: AI grouping pass over existing product names

**Files:**
- Modify: `ai/analyze.ts`
- Modify: `ai/anthropic.ts`
- Create: `ai/group-products.ts`
- Create: `lib/items/ai-groups.ts`
- Create: `lib/items/ai-groups.test.ts`
- Modify: `app/(app)/items/actions.ts`
- Modify: `components/items/merge-suggestions.tsx`
- Create: `ai/group-products.test.ts` (prompt, strict schema shape, `analyzeText` mocked)
- Modify: `lib/items/similar.ts` (`"AI"` merge reason, exported `compareKeep`)
- Modify: `app/(app)/items/page.tsx` (stored AI pairs combined with the rules pairs)

- [x] `analyzeText(prompt, schema, llmConfig)` in `ai/analyze.ts`, sharing the Anthropic fallback/error mapping and the OpenAI responses call with `analyzeTransaction`
- [x] `ai/group-products.ts`: grouping prompt and schema, calls `analyzeText`
- [x] `aiGroupsToPairs(groups, products, dismissed)` and `parseAISuggestions(value)` in `lib/items/ai-groups.ts`: unknown names dropped, single-member groups dropped, pairs deduplicated against rules pairs
- [x] `findDuplicatesWithAIAction`: runs the call, `debitTokens`, stores `{ createdAt, tokensUsed, pairs }` in `item_merge_ai_suggestions`; the list shows AI pairs with an "AI" badge and the run date, plus an "Ask AI" button
- [x] write tests: `aiGroupsToPairs` with unknown names, duplicates, dismissed and empty groups; `parseAISuggestions` rejects malformed JSON
- [x] run tests, then one real "Ask AI" run in `npm run dev`, noting tokens used - must pass before task 10 (tests passed; Ask AI run skipped - no local database/dev server, no real AI call)

### Task 10: Spend aggregates for insights

**Files:**
- Create: `lib/insights/spend.ts`
- Create: `lib/insights/spend.test.ts`

- [x] `spendByMonth`, `spendBySubCategory`, `spendByStore`, `basketStats`, `priceChanges` and a `monthRange(from, to)` parser per Technical Details
- [x] ➕ `inMonthRange(rows, range)` filter for the page; every function takes the default currency code
- [x] write tests: Auckland month boundary (UTC evening on the last day), income rows left out, other currency kept out of totals, discount lines netted into `discount`, `not itemised` makes sub-category buckets sum to receipt totals (including a receipt over its total), null `issuedAt` skipped, store grouping via `storeGroups`, price change needs two different days, median and top movers
- [x] write tests: `monthRange` with bad input falls back to all months
- [x] run tests - must pass before task 11

### Task 11: Insights page and dashboard card

**Files:**
- Create: `app/(app)/insights/page.tsx`
- Create: `app/(app)/insights/loading.tsx`
- Create: `components/insights/month-chart.tsx`
- Create: `components/insights/bar-list.tsx`
- Create: `components/insights/price-changes.tsx`
- Create: `components/dashboard/month-spend-widget.tsx`
- Modify: `app/(app)/dashboard/page.tsx`
- Modify: `components/sidebar/sidebar.tsx`
- Modify: `components/sidebar/mobile-menu.tsx`
- ➕ Create: `app/(app)/insights/layout.tsx`, `components/insights/range-picker.tsx`, `lib/insights/format.ts` + `format.test.ts`; Modify: `models/stats.ts` (`getSpendTransactions`), `lib/insights/spend.ts` (export `aucklandMonth`)

- [x] load the `dataviz` skill, then build an inline-SVG month column chart and CSS bar lists (no new dependency), theme colours only
- [x] `/insights` page: month range picker, monthly spend, sub-category (with "not itemised") and store bars, basket stats, price changes; empty state when no data in range
- [x] sidebar and mobile menu entry "Insights" after Items
- [x] dashboard `MonthSpendWidget`: this month's spend and receipts vs last month, link to `/insights`
- [x] write tests for any pure formatting helper added here (e.g. axis ticks)
- [x] run tests, `npm run lint`, then check `/insights` and the dashboard in `npm run dev` at desktop and phone width - must pass before task 12 (tests and lint passed; dev check skipped - no local database/dev server)

### Task 12: Box backup status file

**Files:**
- Modify: `deploy/box/backup.sh`
- Modify: `deploy/box/restore.sh`
- Create: `lib/backups/status.ts`
- Create: `lib/backups/status.test.ts`

- [x] `backup.sh`: one `EXIT` trap writes `data/backup-status/box.json` (tmp + mv) with `ok` from the exit code and `lastOkDay` carried from the previous file on failure; its rsync excludes `/backup-status/`
- [x] `restore.sh`: both `rsync` calls exclude `/backup-status/`
- [x] `parseBackupStatus` and `backupAge` in `lib/backups/status.ts`
- [x] write tests: valid box/laptop files, missing file, malformed JSON, `ok:false` with an older `lastOkDay`, thresholds at the edges
- [x] run tests, `bash -n` on both scripts, then on the box one run with `DB_CONTAINER=bogus` (expect `ok:false`, `lastOkDay` kept) and one normal run - must pass before task 13 (box had no box.json before, so the bogus run wrote lastOkDay null; carry-over of an older lastOkDay checked locally with a stub podman; shellcheck not installed locally or on the box)
- [x] ➕ `backup.sh`: psql runs without `podman exec -i`, so the script also works when piped into `bash -s`

### Task 13: Laptop pull script and scheduled task

**Files:**
- Create: `deploy/laptop/pull-backup.ps1`
- Create: `deploy/laptop/register-task.ps1`
- Create: `deploy/laptop/README.md`

- [x] `pull-backup.ps1` per Technical Details: newest unpulled day, hash lists over ssh, hardlinks for unchanged uploads, tar stream for the rest, images by new name only, full sha256 verification, rename, retention, `laptop.json` on the box, log line per run; `-WhatIf` lists what it would do
- [x] failure leaves no `<day>` folder, writes `ok:false` to `laptop.json`, exits non-zero
- [x] `-Assemble <day> -To <dir>` mode
- [x] `register-task.ps1`: daily 09:00, run only when logged on, StartWhenAvailable, pwsh with the script and destination; `icacls` on the destination
- [x] README: what is pulled, disk use, how to assemble and restore (`bash restore.sh <dir>`), how to change destination
- [x] checks: `-WhatIf` over fabricated day folders proves retention; one real pull (second run hardlinks unchanged uploads); a corrupted copy fails verification; an assembled day copied to a scratch folder on the box passes `restore.sh <dir>` without `--yes` (verify-only) (all against test destinations; task registration only checked with `-WhatIf`)
- [x] ➕ `-Day <day>` pulls a given day and `-Verify <day>` re-checks a pulled day; each day keeps `FILES.sha256` (every pulled file, usable with `sha256sum -c` on the box)

### Task 14: Backup age in the sidebar

**Files:**
- Create: `models/backup-status.ts`
- Create: `components/sidebar/backup-status.tsx`
- Modify: `components/sidebar/sidebar.tsx`
- Modify: `components/sidebar/mobile-menu.tsx`
- Modify: `app/(app)/layout.tsx`

- [x] `getBackupStatus()` reads `box.json` and `laptop.json` from `path.join(path.dirname(FILE_UPLOAD_PATH), "backup-status")` (missing → null) (file reading in `lib/backups/read-status.ts` so it is testable; a file of the wrong kind or malformed also → null)
- [x] layout passes the status to the sidebar like `unsortedFilesCount` (as a `backupSummary` computed on the server, so the label does not drift between server and client render)
- [x] sidebar footer next to the build hash: "Backup 3 h · laptop 2 d" with ok/warn/bad colour and a tooltip with the dates; also in the mobile sheet (native `title` tooltip like the build hash; the mobile sheet is the same sidebar footer, so `mobile-menu.tsx` needed no change)
- [x] write tests for any label helper not covered in Task 12
- [x] run tests, check in `npm run dev` with sample status files in `./data/backup-status` (fresh, stale, failed, missing) - must pass before task 15 (dev server skipped - no local database; status read checked against sample files)

### Task 15: Verify acceptance criteria
- [x] sub-categories: a new analysis returns list values only; rebuild preview shows the 38 → list mapping; a restore of an old backup ends with list values after the rebuild (verified by code + tests: schema enum = `SUB_CATEGORIES` and `enrichItem` normalises on save (`ai/schema.test.ts`, `enrich.test.ts`); live box has 38 distinct values, every one maps into the list, `planSubCategoryRemap` on the live counts plans 28 changes over 197 rows and nothing on a second run; restore calls `rebuildItemData`, whose remap reads the values inside the same transaction after rows are created; real analysis, preview UI and a real restore: live check after deploy)
- [x] items check: the 14 known mismatched receipts appear in the filter; a re-extract can be accepted and discarded; `extra` keys other than `items` survive (live: SQL rule and `mismatchedTransactionIds` on the same rows both give 14 mismatch, 3 small, 26 ok of 43; re-extract and `extra` verified by code + tests: Discard only clears client state, Accept goes through `replaceTransactionItems` + `mergeExtraItems` (`replace.test.ts` keeps `vat`); real AI re-extract: live check after deploy)
- [x] merges: suggestions appear, merge and dismiss work, a stale suggestion fails safely, the AI pass adds pairs without renaming anything (verified by code + tests: `similar.test.ts`, `aggregate.test.ts` `requireExisting` cases, `ai-groups.test.ts`, `group-products.test.ts`; `findDuplicatesWithAIAction` only writes the `item_merge_ai_suggestions` setting; Items page and a real Ask AI run: live check after deploy)
- [x] insights: monthly totals equal the sum of expense transactions per Auckland month, and sub-category buckets sum to the same (spot-check with a SELECT) (live: SELECT per Auckland month 2025-03 1952.31/24, 2025-04 1699.90/18, 2026-12 50.68/1 equals `spendByMonth` on the same rows; `spendBySubCategory` buckets sum to 3702.89 = month total, not itemised 209.38 = receipt total − SELECT item sum 3493.51)
- [x] backups: box status written on success and failure; laptop pull verified and restorable; sidebar shows both ages (box/laptop runs in Tasks 12-13; live `box.json` ok:true 2026-12-05 and `laptop.json` ok:true, both readable from inside `taxhacker_app_1` at `/app/data/backup-status`; sidebar verified by code + tests (`status.test.ts`, `read-status.test.ts`): live check after deploy)
- [x] run full suite: `npm test`, `npm run typecheck:test`, `npx tsc --noEmit`, `npm run lint` (55 files / 753 tests pass; typecheck and tsc clean; lint 0 errors, 9 warnings all in files untouched by this plan's logic)
- [x] verify every new pure module has a `*.test.ts` beside it (all 11 new pure modules under `lib/**`/`ai/**` have one; `lib/reextract-items.ts` is the DB/AI glue, not pure)

### Task 16: [Final] Update documentation
- [x] README.md: sub-category list, items check and re-extract, merge suggestions, insights, laptop backup pull
- [x] CLAUDE.md: sub-categories come from `SUB_CATEGORIES` only; item writes go through `enrichItems` (restores via the rebuild); items-only writes keep the rest of `extra`
- [x] `deploy/box/README.md`: status file and the laptop copy
- [x] move this plan to `docs/plans/completed/` (done by the orchestrator after the review round)

## Post-Completion
*Items requiring manual intervention or external systems - no checkboxes, informational only*

**Deploy and one-off runs:**
- deploy to the box as usual; check the build hash in the sidebar
- Settings → Backups → preview, check "protein/proteins", then Rebuild item data
- Transactions → "Items don't add up": re-extract the 14 receipts one by one (about 14 AI calls on the configured model), accept or discard each
- Items → Possible duplicates: work through the list; run "Ask AI" once and review its pairs

**Laptop:**
- run `deploy/laptop/register-task.ps1` once; confirm the next morning that `pull.log` has a line and the sidebar shows the laptop age
- the laptop copy only exists while the laptop is home and on; an off-site copy (cloud or a second location) stays open as a later decision

**Manual verification:**
- `/insights` and the dashboard card on the phone
- once a quarter: assemble a laptop day and run `restore.sh` verify-only on the box
