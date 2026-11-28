# Line-item prices, repeat buys, bulk edit, duplicate guard and photo capture

## Overview
- eight features for a single-user grocery-receipt setup (Auckland, NZ), built on `me-mods` (Next 15.5, Prisma 6, Postgres 17, Podman), without the upstream merge
- they replace jobs done by hand in the last session: bulk re-dating, item-level CSV for spend analysis, store price comparison, repeat-buy detection, duplicate-receipt clean-up, and date fixes after misread DD/MM dates
- features:
  1. receipt date order hint (DD/MM by default) in the analysis prompt, plus narrow date sanity flags
  2. better line-item data: standard product name, pack size and unit, unit price; filled by the model for new receipts and by a rules parser for existing ones
  3. line items included in backups, plus a rebuild of item data after restores
  4. bulk edit of transactions: set or shift dates, move to a month keeping the day, set category, project, merchant, type
  5. line-item CSV export, one row per item
  6. items and prices page: price history per product and store, price per kg/L/each, rename/merge of product names; repeat-buy tracker with a "probably due" list
  7. duplicate guard: content hash at upload (unique per user), exact plus fuzzy match at save, side-by-side modal (ported by hand from upstream `a7c4528`)
  8. take a receipt photo in the phone browser and upload it straight to Unsorted, so the photo is not kept in the phone's gallery

## Context (from discovery and the two plan reviews)
- `prisma/schema.prisma`: `TransactionItem` (table `transactionitems`, no `userId`) has name, description, subCategory, quantity, unit, unitPrice (cents), total (cents); `File` has `analysis` JSONB; no content hash
- item write paths: `createTransaction` (called by Unsorted save `app/(app)/unsorted/actions.ts`, create `app/(app)/transactions/actions.ts`, CSV import `app/(app)/import/csv/actions.tsx`) and `updateTransaction` (Edit; a normal Edit submits no items, the no-items branch keeps relation/legacy `extra.items` under a FOR UPDATE lock); `models/transaction-items.ts` CRUD helpers have no callers
- `forms/transaction-items.ts`: `transactionItemFormSchema` is a plain `z.object`; it strips unknown item keys before either write; unitPrice arrives as a string transformed to cents
- `components/transactions/edit.tsx` maps relation rows to `TransactionItemFormValues` field by field
- the provider schema emits `items` only when the user's `items` field row has an `llm_prompt`; `models/defaults.ts` seeds none
- `models/backups.ts`: generic `modelToJSON` (`findMany({ where: { userId } })`), `modelFromJSON` (counts even on failure), transactions restored with `id: json.id`; `cleanupUserTables` in `app/(app)/settings/backups/actions.ts` deletes by `userId`; `restoreBackupAction` restores tables, then copies uploaded files; backup download in `app/(app)/settings/backups/data/route.ts`; `transactionitems` is not backed up
- `lib/analyze-file.ts` `analyzeUnsortedFile`: common post-analysis path for both providers, before `storeFileAnalysis`; `issuedAt` is seeded with a prompt and `isVisibleInAnalysis: true`, not in `NEVER_UNCERTAIN`
- `forms/settings.ts` `settingsFormSchema` strips unknown keys before upsert
- `models/transactions.ts` `getTransactions` includes category/project only, typed `Transaction[]`
- `app/(app)/files/actions.ts` `uploadFilesAction` (returns `ActionState<null>`, uploads in `Promise.all`), callers: `components/files/upload-button.tsx` (navigates to /unsorted), `components/files/screen-drop-area.tsx`, `components/dashboard/drop-zone-widget.tsx`; `components/transactions/transaction-files.tsx` → `uploadTransactionFilesAction`
- `components/unsorted/analyze-form.tsx` calls the save action manually in a transition (its `useActionState` is for delete); `components/transactions/create.tsx` binds `useActionState` directly with uncontrolled defaults; Unsorted save accepts already-reviewed files and creates the transaction before moving the file
- `components/export/transactions.tsx` export dialog; `app/(app)/export/transactions/route.ts`
- Server Action body limit 256 MB (`next.config.ts`); self-hosted mode skips the storage cap
- upstream `a7c4528`: `findDuplicateTransaction` (exact merchant/total/issuedAt/currency), `DUPLICATE_FOUND` with `duplicateData`, `components/transactions/duplicate-modal.tsx`
- no test framework today; baseline (2026-11-29, after the security patch): `npx tsc --noEmit` 0 errors, `npm run lint` 4 errors (pre-existing `no-explicit-any`)

## Development Approach
- **testing approach**: Regular (code first, then tests). Vitest is added in Task 1; every task that adds pure logic adds unit tests for it
- complete each task fully before moving to the next; small, focused changes
- **CRITICAL: every task MUST include new/updated tests** for the pure logic it adds or changes; success and error/edge cases
- **CRITICAL: all tests must pass before starting next task**
- **CRITICAL: update this plan file when scope changes during implementation**
- after every task: `npm test`, `npx tsc --noEmit` (0 errors), `npm run lint` (0 errors once Task 2's lint fix is in; until then no new errors)
- never run `prisma migrate dev` or a backup restore against the live DB; never start Docker (Podman only); `pg_dump` before any live migration or data rewrite; app checks that need the new columns run against a disposable migrated Postgres container, not the live one, until Task 13
- code style: project CLAUDE.md (2 spaces, double quotes, no semicolons, 120 cols); comments sparingly, lowercase, only for decisions/workarounds

## Testing Strategy
- **unit tests** (Vitest, `*.test.ts` beside the module): pure modules only, no DB, in `lib/**` and `ai/**`; anything tested is factored out of models/actions into a pure function first
- **live** (Task 13): migration, rebuild, restore round trip on a disposable Postgres container, concurrent identical uploads, duplicate confirm/cancel, phone photo; pure tests do not cover these boundaries

## Progress Tracking
- mark completed items with `[x]` immediately when done
- add newly discovered tasks with ➕ prefix
- document issues/blockers with ⚠️ prefix
- keep plan in sync with actual work done

## Solution Overview
- **item data**: three nullable columns on `TransactionItem` (`product_name`, `pack_size`, `pack_unit`); price per kg/L/each derived at read time. One pure module (`lib/items/parse.ts`) parses packs and normalises names; `enrichItem` fills only what the model left empty, on every write path, after the raw-to-cents conversion; the relation row and the legacy `extra.items` mirror come from the same enriched values
- **rename/merge**: bulk update of `product_name` by item ids, matched in memory with `productKey()`; merging A into B = renaming A to B; no alias table (new receipts can bring a drifted name back)
- **items page and repeat-buy**: read-only aggregations over the user's items joined to transactions, computed in pure functions from one query
- **backups**: items nested inside each transaction row of `transactions.json` and restored as a nested create with their transaction (ownership through the parent); old archives without nested items fall back to rebuilding from `extra.items` only when no item rows exist
- **duplicate guard**: `files.content_hash` with a unique `(user_id, content_hash)` constraint (Postgres allows many NULLs); uploads dedupe the batch by hash, refuse known hashes, and treat a unique violation as "already uploaded" after deleting the written file. At save, a pure scorer compares the draft with nearby transactions on top of upstream's exact rule; the action returns `DUPLICATE_FOUND`, a modal offers "Save anyway" / "Cancel"; confirmation re-dispatches the exact first-submitted FormData snapshot with `confirmDuplicate`
- **date order**: setting `receipt_date_order` (DMY default, MDY, YMD) added to the prompt; a pure `checkIssuedAt` flags impossible, future and very old dates, and a day/month swap only when the swapped date is clearly more plausible against the upload date
- **bulk edit**: one server action with ids plus a patch; per-row calendar date maths in a pure function inside one DB transaction
- **photo capture**: file input with `capture="environment"` (works over plain HTTP, unlike `getUserMedia`), downscaled in the browser (long edge 2400 px, JPEG q 0.85), uploaded through `uploadFilesAction` directly without navigating away

## Technical Details
- migration (generated offline in the Linux image with `--network none`):
  - `ALTER TABLE "transactionitems" ADD COLUMN "product_name" TEXT, ADD COLUMN "pack_size" DOUBLE PRECISION, ADD COLUMN "pack_unit" TEXT;`
  - `ALTER TABLE "files" ADD COLUMN "content_hash" TEXT;` + `CREATE UNIQUE INDEX ... ON "files"("user_id", "content_hash");`
- pack per **sale unit**: `pack_unit` ∈ `g`, `ml`, `each`; `125G` → 125 g; `1KG` → 1000 g; `10L` → 10000 ml; `6X330ML` → 1980 ml; `2L 8 PACK` → 16000 ml; `12PK`, `12/12PK`, `DOZEN` → 12 each; items sold by weight (`unit` kg) → 1000 g per unit (`unit` g → 1 g), quantity stays the weight
- price per base unit = `total / (quantity × pack_size)`, scaled to per kg (g × 1000), per L (ml × 1000) or per each; null when pack unknown, quantity ≤ 0 or total ≤ 0. Example: GARLIC, unit kg, quantity 0.095, total 475 → 475 / (0.095 × 1000) × 1000 = 5000 cents per kg
- comparisons (cheapest store, price history) only within the same `pack_unit` dimension and currency
- LLM item schema adds required nullable members: `productName` (string), `packSize` (`anyOf: [{type: number}, {type: null}]`), `packUnit` (`anyOf: [{type: string, enum: [g, ml, each]}, {type: null}]`); the nullable branches stay separate from any parent `type`
- duplicate rule: exact = same merchant, total, issuedAt (calendar day), currency (upstream); fuzzy = same currency and |Δtotal| ≤ 1 cent and |Δdays| ≤ 1 and (normalised merchant first-two-token overlap or either merchant empty); the transaction being edited is excluded by the scorer's caller-supplied id
- date checks: strict ISO calendar date (no `Date.parse` rollover); calendar days in `Pacific/Auckland`; flags: not a real date (raw text kept in the reason), future (> upload day + 1), older than 3 years, swap only when parsed date is future or > 60 days before upload while the swapped date lies in [upload − 60 days, upload + 1 day]
- repeat-buy: products with ≥ 3 distinct purchase days; median gap; next due = last + median; `due` when today ≥ next due − 2 days, `soon` when today in [next due − 7, next due − 2), `lapsed` when overdue > 3 × median, else `ok`
- line-item CSV columns: date, merchant, transaction id, category, project, item name, product name, quantity, unit, pack size, pack unit, unit price, total, currency, price per kg/L/each; text values starting with `= + - @` are prefixed with `'` (numbers stay numbers)

## What Goes Where
- **Implementation Steps**: code, migration, tests, docs in this repo; image rebuild and live checks
- **Post-Completion**: the user's own review of item names and phone checks

## Implementation Steps

### Task 1: Add Vitest and record the baseline

**Files:**
- Modify: `package.json`, `tsconfig.json`
- Create: `vitest.config.ts`
- Create: `lib/utils.test.ts`

- [x] confirm baseline: `npx tsc --noEmit` 0, `npm run lint` 4 errors (confirmed)
- [x] add `vitest` (dev) and `npm test` (`vitest run`); config resolves `@/`, node environment, includes `lib/**/*.test.ts` and `ai/**/*.test.ts`, excludes `node_modules`, `.next`, `data` (vitest ^4.1.12; 5.x needs `@types/node` ≥ 22)
- [x] exclude `**/*.test.ts` and `vitest.config.ts` from `tsconfig.json` so `next build` never type-checks them (Vitest type-checks nothing; tests still run under `npm test`)
- [x] run `npx prisma generate && npx next build` once locally to prove the build ignores test files (build passed)
- [x] write a smoke test for one pure helper in `lib/utils.ts` (success + edge case) (`formatBytes`, `codeFromName`)
- [x] run tests - must pass before next task (4/4 pass)
- ⚠️ the user-level `~/.npmrc` sets `os=linux`, so npm skips the win32 rolldown binding Vitest needs; it was unpacked by hand into `node_modules/@rolldown/binding-win32-x64-msvc` (local only, lockfile unchanged). If `npm test` reports "Cannot find native binding" after a later `npm install`, run `npm pack @rolldown/binding-win32-x64-msvc@1.2.19` and unpack it there again

### Task 2: Receipt date order hint and date sanity flags

**Files:**
- Create: `lib/dates/check-issued-at.ts`
- Create: `lib/dates/check-issued-at.test.ts`
- Create: `ai/prompt.test.ts`
- Modify: `ai/prompt.ts` (`buildLLMPrompt` gains a date-order parameter), its callers
- Modify: `lib/analyze-file.ts` (`analyzeUnsortedFile`, after analysis and before `storeFileAnalysis`)
- Modify: `forms/settings.ts` (`receipt_date_order: z.enum(["DMY","MDY","YMD"]).optional()`), `components/settings/llm-settings-form.tsx` (or the form owning LLM options)

- [x] ➕ (user request) fix all existing `npm run lint` errors first, as this task's own first commit (no rule disabling, no blanket `eslint-disable`); from then on every task ends with 0 lint errors (4 `no-explicit-any` errors replaced with real types; 8 pre-existing warnings left)
- [x] setting `receipt_date_order` with a select in Settings → LLM; missing row = DMY (shown for hosted and self-hosted; invalid values also fall back to DMY)
- [x] `buildLLMPrompt` appends one sentence with the date order and asks for ISO `YYYY-MM-DD`
- [x] pure `checkIssuedAt(value, uploadedAt, order)` per Technical Details; pure `mergeUncertain(existing, field, reasons)` merges into an existing `issuedAt` entry without duplicates (reasons joined with "; ")
- [x] `analyzeUnsortedFile` applies both only when `issuedAt` is among the user's eligible uncertain fields (upload date = `file.createdAt`; flags go into the stored analysis and the returned result)
- [x] write tests for `checkIssuedAt` (valid, 2025-04-31, future, very old, swap that is more plausible, swap that is not, non-swappable 13/04, empty, Auckland day boundary)
- [x] write tests for `mergeUncertain` and for the prompt sentence per order
- [x] run tests - must pass before next task (21/21 pass; tsc 0; lint 0 errors, 8 pre-existing warnings)

### Task 3: Schema migration and the shared file hash helper

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/<timestamp>_items_pack_and_file_hash/migration.sql`
- Create: `lib/files/hash.ts`
- Create: `lib/files/hash.test.ts`

- [x] `TransactionItem`: `productName String? @map("product_name")`, `packSize Float? @map("pack_size")`, `packUnit String? @map("pack_unit")`
- [x] `File`: `contentHash String? @map("content_hash")`, `@@unique([userId, contentHash])`
- [x] generate the SQL offline in the Linux image with `--network none`; review by hand that it only adds columns and the unique index (no DROP, no type change) (`20261129090000_items_pack_and_file_hash`: two `ADD COLUMN` statements plus `files_user_id_content_hash_key`; not applied to any DB yet)
- [x] `npx prisma generate`; tsc 0
- [x] ➕ (Codex on dada296, MINOR) add a dev-only `tsconfig.test.json` (extends the app config, includes `lib/**/*.test.ts`, `ai/**/*.test.ts`, `vitest.config.ts`, replaces the inherited `exclude`) and an `npm run typecheck:test` script (`tsc -p tsconfig.test.json --noEmit`); run it with the other checks from now on (0 errors; `incremental: false` so it writes no build-info file)
- [x] `sha256Hex(bytes)` in `lib/files/hash.ts`; write tests (known vector, empty buffer) (plus Buffer vs Uint8Array parity)
- [x] run tests - must pass before next task (24/24 pass; tsc 0; typecheck:test 0; lint 0 errors)

### Task 4: Item name and pack parser

**Files:**
- Create: `lib/items/parse.ts`
- Create: `lib/items/parse.test.ts`

- [x] ➕ (Codex on 2bc263b, MINOR) `analyzeUnsortedFile` stores a validated `issuedAt` in canonical `YYYY-MM-DD` (trimmed) so the native date input does not show it empty; test the normaliser (`normalizeIssuedAt`, runs for every analysis; invalid text kept raw for the flag)
- [x] ➕ (Codex on 2bc263b, MINOR) `mergeUncertain` collapses repeated entries for the same field into one (reasons joined, no duplicates); add a test with a model-repeated `issuedAt` (collapses into the first entry's position, reasons split on "; " before de-duplicating)
- [x] `parsePack(name, unit)` → `{ packSize, packUnit } | null` per Technical Details (pack per sale unit) (sale unit kg/g/L/ml wins over the name; first size token wins, so `800G 13G` → 800 g)
- [x] `normalizeProductName(name)` → title-case display name without pack tokens, `(MARKDOWN)`, `%`, `/SO`, store codes, doubled spaces; `productKey(name)` → lowercase, space-collapsed grouping key (store code = standalone 4+ digit run; `2%` after a digit kept)
- [x] `pricePerBaseUnit({ total, quantity, packSize, packUnit })` → `{ cents, per: "kg" | "L" | "each" } | null` (cents rounded to an integer)
- [x] write tests with real names: RASPBERRIES 125G, FORTUNE FAVOURS MYSTIC HAZY 6X330ML, OTAKI VALLEY FREE RANGE EGGS 12/12PK, TONGARIRO NATURAL SPRING WATER BOX 10L, ONGARIO NATURAL SPRING WATER 2L 8 PACK, GURNARD FILLETS (MARKDOWN), MEYER CHEESE CUMIN 800G 13G
- [x] write tests for GARLIC kg 0.095 at 475 cents → 5000 cents/kg, no-pack names, zero/negative totals, quantity 0
- [x] run tests - must pass before next task (41/41 pass; tsc 0; typecheck:test 0; lint 0 errors)

### Task 5: Enrich items from the model and on every save

**Files:**
- Modify: `ai/schema.ts`; Create: `ai/schema.test.ts`
- Create: `lib/items/enrich.ts`, `lib/items/enrich.test.ts`
- Modify: `forms/transaction-items.ts` (optional `productName` string max 128, `packSize` number nullable, `packUnit` enum nullable; unitPrice accepts a number or string)
- Modify: `models/transactions.ts` (create + update item mapping), `models/transaction-items.ts` (`TransactionItemData`)
- Modify: `components/transactions/edit.tsx` (carry the new fields), `components/transactions/transaction-items-table.tsx` (pack and price per unit columns)
- Modify: `models/defaults.ts` (seed the `items` field with an `llm_prompt` for new accounts)
- Modify: `app/(app)/import/csv/actions.tsx` (exclude `items` from CSV column mapping)

- [x] item schema adds the three required nullable members per Technical Details (each with a description; shape matches the Anthropic SDK's strict transform)
- [x] `enrichItem(item)`: valid model values win, else parser values; `unitPrice` in cents = round(total / quantity) when missing and quantity > 0; runs after the raw-to-cents conversion (model pack used only when size > 0 and unit valid together; form schema turns a bad pack value into null instead of failing Save)
- [x] create and update write the new columns; the `extra.items` mirror is built from the same enriched values (no-items Edit branch untouched)
- [x] Edit shows pack and price per unit; new accounts get line items without editing fields (`items` field seeded, `isExtra`, type `array`; `formatPack` helper; CSV import skips an `items` column)
- [x] write tests for `enrichItem` (model wins, parser fallback, invalid model values replaced, unitPrice fill, quantity 0)
- [x] write tests for the item JSON schema (required keys, nullable `anyOf` shapes, enum)
- [x] run tests - must pass before next task (58/58 pass; tsc 0; typecheck:test 0; lint 0 errors)

### Task 6: Line items in backups and the item-data rebuild

**Files:**
- Modify: `models/backups.ts` (transactions entry exports/imports nested `items`; `modelFromJSON` counts successes only)
- Modify: `app/(app)/settings/backups/actions.ts` (`restoreBackupAction` runs the rebuild after the uploaded-files loop), `app/(app)/settings/backups/data/route.ts` if the export query lives there
- Create: `lib/items/backup-rows.ts`, `lib/items/backup-rows.test.ts`
- Create: `lib/items/rebuild.ts`, `lib/items/rebuild.test.ts`
- Modify: `models/transaction-items.ts` (rebuild runner)
- Modify: settings backups page (a "Rebuild item data" button with counts)

- [x] ➕ (Codex on 6c8f3f1, MAJOR, own first commit) parser: drop the unconditional sale-unit override. A recognised sale unit (kg/g/l/ml) means a measured quantity only when the quantity is fractional; an integer quantity with an explicit size in the name (or in the `unit` column, e.g. unit `250g`, `900ml`) is a pack count and uses that size; when the two readings conflict or the size token looks like OCR noise (`8 8ML`, a bare trailing number like `PACK 300`), return no pack (price unknown) instead of guessing. Read count evidence like `12S` and unit `dozen`. Add the confirmed live cases as tests: Stoneleigh Pinot Gris 750ML unit ml qty 1 → 750 ml; Chef Seng sesame oil 375ML unit ml qty 1 → 375 ml; LH White Sesame Seed 500g unit g qty 1 → 500 g; Everest Bliss Coffee Beans unit kg qty 2 total 1798 → unknown or 200 g packs, never $8.99/kg; Apples Granny Smith 0.695 kg → kg basis; Good Buzz Kombucha Feijoa `8 8ML` → unknown; Tomatoes Premio On Vine Pack 300 → unknown; Henergy Cage Free Eggs Size 7 12S → 12 each; Anchor Sour Cream Original 2PK unit 250g → 500 g; Momojo kefir unit 900ml → 900 ml. Re-run `enrichItem` tests (`parsePack(name, unit, quantity)`; a whole quantity of a bare sale unit with no size returns null; unit column size must match the name's single or whole pack)
- [x] ➕ (Codex on ca4868e, MINOR, same first commit) `analyzeUnsortedFile` puts only a validated date-only `issuedAt` into the draft (a datetime or invalid value becomes empty and its raw text stays in the flag reason), and calls `mergeUncertain` for an eligible `issuedAt` whenever flags exist, not only when the checker adds a reason; tests for both (pure `applyIssuedAtChecks` in `lib/dates/check-issued-at.ts`)
- [x] backup: each transaction row carries `items` (relation rows, money in cents, product data included); restore creates them nested with their transaction; rows from old archives restore unchanged (`include` on the backup entry; `modelFromJSON` now counts successes only)
- [x] pure `planItemRebuild(transactions, items, files)`: create rows from `extra.items` only for transactions with no item rows (legacy money treated as cents), fill null product name/pack via `enrichItem`, list files without `content_hash` (pack filled only when both columns are null; hash assignment is a separate pure `planFileHashes`)
- [x] runner applies the plan per user in one DB transaction; hashes are computed from files on disk via `sha256Hex`; for identical bytes only the oldest file gets the hash, the rest stay NULL and are reported; counts reflect successful writes; idempotent (`rebuildItemData(user)`: files hashed before the transaction, user's transactions locked FOR UPDATE inside it; not run against a DB yet, live in Task 13)
- [x] restore calls the runner after attachment bytes are copied; Settings → Backups has a "Rebuild item data" button (a rebuild failure after restore is reported as a counter, the restore still succeeds)
- [x] write tests for `backup-rows` (round trip of a transaction with items, old row without items)
- [x] write tests for `planItemRebuild` (no-op on clean data, creates from `extra.items`, fills only nulls, keeps model values, identical-hash files, idempotent second run)
- [x] run tests - must pass before next task (85/85 pass; tsc 0; typecheck:test 0; lint 0 errors)

### Task 7: Bulk edit of transactions

**Files:**
- Create: `lib/transactions/bulk-patch.ts`, `lib/transactions/bulk-patch.test.ts`
- Modify: `models/transactions.ts` (`bulkUpdateTransactions`)
- Modify: `app/(app)/transactions/actions.ts` (`bulkUpdateTransactionsAction`)
- Modify: `components/transactions/bulk-actions.tsx`
- Create: `components/transactions/bulk-edit-dialog.tsx`

- [x] ➕ (Codex on 6b46997, MAJOR, own first commit) the transactions list never renders a structured extra value raw: the `items` column (or any array/object extra) shows a scalar summary such as "3 items" (`components/transactions/list.tsx`); test the pure cell formatter (`formatExtraCell` in `lib/transactions/extra-values.ts`; objects show "N fields")
- [x] ➕ (Codex on 6b46997, MINOR, same first commit) the ordinary transactions CSV export leaves out `items` by default (deselected like files/text in `components/export/transactions.tsx`) and the route never writes `[object Object]` (skip or JSON-serialise structured values); test the value formatter (`toCsvValue`: structured values JSON, lists of plain values comma-joined as before)
- [x] patch: date = set | shift ±N days | move to year-month keeping the day (clamped to month end); categoryCode, projectCode, merchant, type = set or leave (`bulkPatchSchema`, strict; blank merchant/codes mean leave, no clearing)
- [x] pure `applyDatePatch(date, patch)` with calendar maths in `Pacific/Auckland`; rows without a date are skipped for shift/move and counted (day read in Auckland, written as UTC midnight like the forms; `planBulkUpdate` still writes the other fields of an undated row)
- [x] server action validates with zod (empty patch rejected), scopes every row to the current user, applies per-row dates in one DB transaction, revalidates, returns updated/skipped counts (category/project checked against the user's lists; also returns a `missing` count)
- [x] "Edit…" in the bulk menu opens a dialog; category/project selects from the user's lists; confirm shows the row count (`BulkEditDialog`; button "Update N transactions", toast with counts; menu made non-modal)
- [x] write tests for `applyDatePatch` (set, shift across month/year, move with day 31 → 30/28/29, null date) (plus Auckland day boundary and DST start)
- [x] write tests for patch validation (empty, unknown type, bad month) (plus zero/fractional shift, impossible set date, unknown keys, uuid ids, form → patch builder, `planBulkUpdate`)
- [x] run tests - must pass before next task (110/110 pass; tsc 0; typecheck:test 0; lint 0 errors)

### Task 8: Line-item CSV export

**Files:**
- Create: `lib/export/item-rows.ts`, `lib/export/item-rows.test.ts`
- Modify: `models/transactions.ts` or `models/transaction-items.ts` (user-scoped item query reusing the transactions filters: ids from `getTransactions`, then `transactionItem.findMany({ where: { transactionId: { in: ids } } })`)
- Create: `app/(app)/export/items/route.ts`
- Modify: `components/export/transactions.tsx` ("Export line items (CSV)" with the same filters)

- [x] ➕ (Codex on ee14ee1, MINOR, own first commit) parser: keep a size the `unit` column corroborates even when the name looks noisy (Jeds Coffee Co Beans 5 200g, unit 200g → 200 g); a size of 1–9 ml/g for a drink or food bottle that the name does not otherwise support (Good Buzz Kombucha Feijoa `8 mL`) → unknown; tests for both (any g/ml size under 10 needs a count or a unit-column size behind it; no drink/food keyword list)
- [x] ➕ (Codex on ee14ee1, MINOR, same first commit) rebuild writes guard independently: productName only `where productName is null`, pack pair only `where packSize is null and packUnit is null` (updateMany with the id), so a concurrent rename is never overwritten (pure `itemFillWrites`; an item counts as filled when either write lands)
- [x] ➕ (Codex on ee14ee1, MINOR, same first commit) `files.json` restore keeps a valid archived `createdAt`; the rebuild's duplicate-bytes notice says "already held by another file" when an existing hash owner wins (`archivedDate` exported from `backup-rows`; duplicates carry `heldBefore`)
- [x] pure `buildItemRows(transactions, items)` → columns in Technical Details; money in major units, 2 decimals; price per base unit from the parser (stored pack only; price split into "Price per kg/L/each" and a "Price per" unit column; a transaction without items gives no row; category/project as names)
- [x] route: same filters, CSV with BOM via `@fast-csv/format`, `Content-Disposition: attachment; filename=items-<date>.csv` (`/export/items`, date is the Auckland day; items via user-scoped `getItemsForTransactions`; "Export line items (CSV)" button in the export dialog)
- [x] write tests for `buildItemRows` (several items, transaction without items, null pack, discount line, currency)
- [x] write tests for CSV-injection escaping (text with `=`, `+`, `-`, `@`; negative numbers unchanged) (tab/CR prefixed too)
- [x] run tests - must pass before next task (126/126 pass; tsc 0; typecheck:test 0; lint 0 errors)

### Task 9: Duplicate guard (upload hash and save-time match)

**Files:**
- Create: `lib/duplicates/match.ts`, `lib/duplicates/match.test.ts`
- Create: `lib/files/dedupe-batch.ts`, `lib/files/dedupe-batch.test.ts`
- Modify: `models/files.ts` (find by hash), `models/transactions.ts` (`findDuplicateCandidates` querying only the ±1-day, ±1-cent window)
- Modify: `app/(app)/files/actions.ts`, `app/(app)/transactions/actions.ts` (`uploadTransactionFilesAction`): hash bytes, dedupe the batch, refuse known hashes, catch the unique violation and delete the written file; result `data: { uploaded, skipped: [{ name, existingFileId, transactionId? }] }`
- Modify: `components/files/upload-button.tsx`, `components/files/screen-drop-area.tsx`, `components/dashboard/drop-zone-widget.tsx`, `components/transactions/transaction-files.tsx` (show skipped files; a duplicate-only upload shows a refusal, not success)
- Modify: `app/(app)/unsorted/actions.ts`, `app/(app)/transactions/actions.ts` (create): parse `confirmDuplicate` separately from `transactionFormSchema`; revalidate draft and owned file; refuse an already-reviewed file; return `DUPLICATE_FOUND` before creating the transaction or moving the file
- Modify: `lib/actions.ts` (`ActionState` gains optional `duplicates`)
- Create: `components/transactions/duplicate-modal.tsx`
- Modify: `components/unsorted/analyze-form.tsx`, `components/transactions/create.tsx` (keep the first-submitted FormData snapshot, show the modal, re-dispatch the snapshot with `confirmDuplicate` in a transition; in-flight guard against double submit)

- [x] ➕ (Codex on 86f560a, MINOR, own first commit) bulk edit: lock the scoped rows (`SELECT ... FOR UPDATE` in id order) before computing relative dates so concurrent shifts cannot lose one; the dialog restores focus to the bulk menu trigger on close, cannot be dismissed (Escape, outside click, X) while the write is pending, and the result toast shows the `missing` count (pure `bulkUpdateSummary` for the toast text, tested)
- [x] pure `normalizeMerchant`, `isExactDuplicate`, `duplicateScore(draft, existing)`, `rankCandidates(draft, rows, excludeId)` per Technical Details (`lib/duplicates/match.ts`; stop words like "the"/"ltd" dropped before the first-two-token overlap; days compared in Auckland; plus `buildDuplicateCheck` → top 5 summaries)
- [x] pure `dedupeBatch(files with hashes)` → unique files plus in-batch duplicates
- [x] uploads per the Files list; mixed batches keep successful files (shared server-only `storeUploadedFiles` in `lib/files/upload.ts`; result also carries `failed`; nothing stored → `success: false`, so a duplicate-only upload is a refusal; skipped/failed files shown in a toast with links)
- [x] save from Unsorted and create transaction show the modal (merchant, date, total, items count, link to existing) with "Save anyway" / "Cancel"; edit-saves never block; "Analyze all" unaffected; CSV import is out of scope (`confirmDuplicate` split off by `splitConfirmDuplicate`; create form dispatches manually so the fields survive the modal)
- [x] write tests for `normalizeMerchant`, `duplicateScore` (exact, 1-cent, ±1 day, different merchant same total/date, empty merchant, different currency) and `rankCandidates` ordering and self-exclusion (plus Auckland day boundary, stop words, `buildDuplicateCheck`, confirm-flag helpers, `uploadOutcome`)
- [x] write tests for `dedupeBatch` (two identical files in one batch, all unique, all identical)
- [x] run tests - must pass before next task (166/166 pass; tsc 0; typecheck:test 0; lint 0 errors)

### Task 10: Take a receipt photo in the browser

**Files:**
- Create: `lib/images/fit.ts`, `lib/images/fit.test.ts`
- Create: `components/files/take-photo-button.tsx`
- Modify: `components/sidebar/mobile-menu.tsx`, `app/(app)/unsorted/page.tsx`, `app/(app)/transactions/page.tsx` (show next to Upload, below the `md` breakpoint)

- [x] ➕ (Codex on 48c607a, MAJOR, own first commit) CSV formula guard also prefixes text starting with LF and the full-width initiators `＝ ＋ － ＠` (plus tab/CR already); tests for each
- [x] ➕ (Codex on b5eeaf3, MAJOR, same first commit) parser: a fractional quantity with a g/ml sale unit is a measured amount only when it is plausible; when the name gives a size that disagrees (live row: Raspberries, unit g, quantity 0.125, total 699 vs "Raspberries 125g" rows at the same price) or the per-unit price would be absurd, return no pack instead of 0.125 g; never globally reinterpret grams as kilograms; test with that row (`parsePack` takes the total as a 4th argument; absurd = over $1000 per kg/L; kg/L sale units unchanged)
- [x] ➕ (Codex on 48c607a, MINOR, same first commit) item export fetches items in id batches (e.g. 1000 per query) so a large filter never exceeds the parameter limit; test the batching helper (`chunk` in `lib/utils.ts`, 1000 ids per query)
- [x] hidden `<input type="file" accept="image/*" capture="environment">`; decode, downscale in a canvas to `fitWithin(width, height, 2400)` (already-small images sent unchanged), `toBlob("image/jpeg", 0.85)`; check `blob.type` before naming the file `receipt-<timestamp>.jpg` (use `.png` if the browser fell back) (`TakePhotoButton`; `createImageBitmap` with EXIF orientation, `<img>` fallback; timestamp is the Auckland `YYYYMMDD-HHMMSS`; any other blob type counts as a failed encode)
- [x] call `uploadFilesAction` directly (no navigation); show "Uploaded. Take another?" only on a real upload; show skipped/duplicate and errors inline (`router.refresh()` updates the unsorted count in place; icon button in the mobile menu, full button in the Unsorted header and next to the empty-state Upload on Transactions, all phone-only)
- [x] if decoding fails, say so and offer "Upload original" explicitly instead of a silent fallback (also when measuring, drawing or encoding fails)
- [x] write tests for `fitWithin` (landscape, portrait, already small, square, zero/invalid sizes) (plus exactly at the limit and a 1 px edge never rounding to 0)
- [x] write tests for the output name/type helper (jpeg, png fallback) (`photoOutput`; plus Auckland midnight and unknown type → null)
- [x] run tests - must pass before next task (184/184 pass; tsc 0; typecheck:test 0; lint 0 errors)

### Task 11: Items and prices page with rename/merge

**Files:**
- Create: `lib/items/aggregate.ts`, `lib/items/aggregate.test.ts`
- Modify: `models/transaction-items.ts` (one user-scoped query for items with merchant/date/currency; `renameProduct` by item ids)
- Create: `app/(app)/items/page.tsx`, `app/(app)/items/[productKey]/page.tsx`, `app/(app)/items/actions.ts`
- Modify: `components/sidebar/sidebar.tsx`, `components/sidebar/mobile-menu.tsx`, `middleware.ts` matcher (`/items/:path*`)

- [x] ➕ (Codex on d545932, MAJOR, own first commit) Unsorted save claims the file server-side: in one DB transaction lock the owned unreviewed file row (`FOR UPDATE`, or a conditional `updateMany` claim on `isReviewed=false`), create the transaction and mark the file reviewed; a concurrent second save gets a refusal and creates nothing; if the file move fails afterwards, roll back or clean up so no transaction is left without its file; test the pure claim/ordering helper (`saveClaimedFile` in `lib/files/claim.ts`: lock → create → move → mark reviewed and link, all inside the DB transaction; the rename is undone when any later step or the commit fails)
- [x] ➕ (Codex on d545932, MAJOR, same first commit) attaching files to an existing transaction appends under a user-scoped `FOR UPDATE` lock on the transaction row (read the current `files` JSON inside the lock), and staged File rows/bytes are removed if linking fails, so concurrent attachments never drop a file (`appendTransactionFiles` + pure `appendFileIds`; `discardStoredFiles` on failure)
- [x] ➕ (Codex on d545932, same first commit) create form: assign the pending FormData snapshot only after the in-flight guard accepts the submit; the form gets `method="post"` so a no-JS submit never puts fields into the URL
- [x] `aggregateProducts(rows)` → per product key: display name, times bought, distinct days, last bought, total spent, per store and pack dimension: last/min/avg price per base unit and last pack price (same currency only) (`lib/items/aggregate.ts`; lines with total ≤ 0 are not purchases; key from the stored product name, else the normalised item name; stores grouped case/space-insensitively; average weighted by amount bought; cheapest = lowest last price within the product's dominant currency and dimension)
- [x] `/items`: searchable table sorted by spend, cheapest store highlighted; links use `encodeURIComponent(productKey)` (client `ItemsTable` gets only aggregated products; sorted by spend in the default currency)
- [x] `/items/[productKey]`: purchase history (date, store, pack, qty, price, price per unit) and per-store summary; "Rename" form; renaming to an existing name merges (`resolveProductKey` accepts the segment encoded or decoded; history rows link to their transaction)
- [x] `renameProduct`: fetch the user's items, match `productKey()` in memory, update `product_name` by ids; revalidate both pages (pure `planRename`; merge takes the target's spelling; ids written in batches of 1000 inside one DB transaction; `revalidatePath("/items", "layout")`)
- [x] write tests for `aggregateProducts` (two stores, mixed packs, discount lines ignored, mixed currencies, empty) (plus store spellings, name fallback, no-pack product, sort/filter/history)
- [x] write tests for rename matching (case/space-insensitive, merge into existing) (plus recase, derived names, empty/too long/unknown, URL key resolution)
- [x] run tests - must pass before next task (215/215 pass; tsc 0; typecheck:test 0; lint 0 errors; `next build` passes; pages not run against a DB yet, live in Task 13)

### Task 12: Repeat-buy tracker ("probably due")

**Files:**
- Create: `lib/items/repeat.ts`, `lib/items/repeat.test.ts`
- Modify: `app/(app)/items/page.tsx` ("Probably due" section above the table)

- [x] ➕ (Codex on a7ed302, MAJOR, own first commit) photo button: always transcode to JPEG when the original is not JPEG/PNG/WebP (iPhone HEIC/HEIF or an empty MIME), even below the size cap; when `createImageBitmap` rejects, retry via an `HTMLImageElement` decode; if both fail, show a format-specific error ("this photo format can't be read; set the camera to Most Compatible / JPEG") and do not offer "Upload original" for HEIC/HEIF; tests for the type decision helper (pure `photoSource(type, name)` in `lib/images/fit.ts`; HEIF by MIME or `.heic/.heif` name; a web MIME wins over the name; empty/unknown types transcode but still offer the original)
- [x] ➕ (Codex on 9a13591, MINOR, same first commit) parser: the per-kg/L price ceiling applies only to fractional g/ml measurements without a corroborating size in the name ("Saffron 0.5g", unit g, qty 0.5, 999 cents → 0.5 g measured); test
- [x] ➕ (Codex on a7ed302, MINOR, same first commit) photo feedback panel is constrained to the viewport on 320 px screens (e.g. fixed/inset positioning or `max-w-[calc(100vw-2rem)]`), and the empty Transactions action row wraps (header icon panel `fixed inset-x-4 top-16` below the fixed mobile menu; in-flow panel `max-w-[calc(100vw-2rem)]`)
- [x] `repeatStats(purchaseDays, today)` per Technical Details (calendar days in `Pacific/Auckland`) (`lib/items/repeat.ts`; next due = last + rounded median; lapsed checked before due; plus `planRepeatBuys` joining products and their cheapest store)
- [x] section lists due/soon items with last bought, usual gap, cheapest recent store and price per unit; lapsed items collapsed below and labelled (old data shows mostly lapsed) (`RepeatBuys` server component, soonest due first; lapsed in a `<details>`, most recent first)
- [x] write tests for `repeatStats` (weekly, irregular, exactly 3 days, same-day duplicates collapsed, soon window, due, lapsed threshold) (plus even-count median, invalid dates, Auckland midnight, `planRepeatBuys`, labels)
- [x] run tests - must pass before next task (234/234 pass; tsc 0; typecheck:test 0; lint 0 errors)

### Task 13: Review fixes and automated acceptance checks
- [x] ➕ (Codex on 90b9585, MAJOR, own first commit) Unsorted save no longer depends on a file move inside the DB commit: keep the file at a stable path (no rename on save; the transaction links the existing file row) or record the move durably and reconcile against committed DB state, so a failed undo, crash or ambiguous commit can never leave bytes and the DB row disagreeing; tests for the chosen helper (stable path: `saveClaimedFile` is lock → create → mark reviewed and link, no move; already moved files keep their recorded paths)
- [x] ➕ (Codex on 90b9585, MAJOR, same first commit) removing a file from a transaction filters the current `files` list under the same user-scoped `FOR UPDATE` row lock as append; Unsorted delete re-checks `isReviewed=false` under the file row lock before deleting; tests for the pure list helper (`detachTransactionFile` + pure `removeFileId`, file row deleted in the same transaction; `deleteUnsortedFile`; bytes unlinked after commit at the real uploads path)
- [x] ➕ (Codex on 4a322a8, MAJOR, same first commit) rename and the item-data rebuild cannot race: run both under one per-user advisory lock (`pg_advisory_xact_lock` on a user-derived key), and rename also renames matching rows the rebuild would create (or the rebuild applies the renamed name); test the planner side (`hashtext(itemDataLockKey(userId))`; pure `planLegacyRename` writes the new name into `extra.items` of item-less transactions, so the rebuild creates renamed rows)
- [x] ➕ (Codex on 4a322a8, MINOR, same first commit) product URL segment encoding never yields `.`/`..` or a double-decode alias (e.g. base64url of the key, decoded once); keys are NFC-normalised; tests (`encodeProductSegment`/`decodeProductSegment`, only the canonical spelling resolves; `productKey` NFC)
- [x] ➕ (Codex on 4a322a8, MINOR, same first commit) "cheapest" label only when at least two distinct comparable stores exist; items sold per piece (`unit` ea/each/pcs/piece, integer quantity) get a 1-each pack so they can be compared; store grouping treats a chain name and its branch name ("New World" / "New World Stonefields") as one store only when one is a word-prefix of the other within the same user's data; tests (new `bestPrice` shows a sole store's price without the badge; `storeGroups` maps a branch to the shortest word-prefix name present; a size or count in the name still wins over a piece unit)
- [x] all eight features from Overview implemented (code review of the plan vs the branch) (date order + flags, item enrichment, backups + rebuild, bulk edit, line-item CSV, items/prices + repeat-buy, duplicate guard, photo capture all wired; live checks stay in Post-Completion)
- [x] `npm test`, `npx tsc --noEmit` (0), `npm run typecheck:test` (0), `npm run lint` (0 errors), `npx prisma generate && npx next build` passes (254/254 pass; lint 0 errors, 8 pre-existing warnings; build passes)

### Task 14: [Final] Update documentation
- [x] README: items page, repeat-buy, bulk edit, line-item export, duplicate guard, date order setting, photo capture, `npm test` (date order bullet under the AI provider section; new "Line items, prices and duplicates" subsection incl. Rebuild item data; `npm test` / `npm run typecheck:test` under Local Development)
- [x] CLAUDE.md: `npm test` (Vitest) under Common Commands; tested logic lives in pure modules under `lib/**` and `ai/**` (plus `npm run typecheck:test`)
- [x] move this plan to `docs/plans/completed/` (moved by the orchestrator at completion)

## Post-Completion
*Items requiring manual intervention or external systems - no checkboxes, informational only*

**Live deploy and checks (orchestrator, after the review round; never by a task subagent)**:
- restore round trip on a disposable Postgres/app pair (never the live DB): back up live, restore into the throwaway pair, compare item counts and product names, then remove the pair
- `pg_dump` to `data/backups/pre-items-features-<date>.dump`; rebuild the image (old one tagged for rollback); recreate the app container; migration applies
- live: "Rebuild item data" counts (transactions with items only in `extra.items` get rows; names/packs filled; duplicate-byte files reported); save a freshly analysed receipt and confirm `product_name` matches the model output, not the parser; `/items` and one product page; bulk-edit two transactions' dates and restore them; line-item CSV opens; re-upload an existing receipt (refused); two identical files dropped together (one kept); a matching save shows the modal (Cancel writes nothing, Save anyway writes once); Settings date order saves
- phone: "Take photo" opens the camera, the shot lands in Unsorted, a second shot follows without leaving the page
- no stored API key in the HTML of any new page
- the matcher found two exact duplicate pairs in live data (Farro Fresh Mt Wellington NZ$60.55 on 2025-03-25 and NZ$72.61 on 2025-04-12, each twice): show them to the user

**Manual verification**:
- on the phone (iOS Safari and/or Android Chrome): take a photo and check it is not in the gallery afterwards (some Android camera apps keep a copy, a phone setting); try a long receipt in portrait
- the phone needs to reach the app: works while port 7331 is open on the LAN; after a move to the CachyOS box with an SSH-tunnel login, the phone needs Caddy (HTTPS + password) or Tailscale
- review product names on `/items` and merge drifted ones; merges are not sticky, a new receipt can bring a drifted name back
- optional: re-analyze old receipts with Opus for model-quality product names (about 42 calls)
- the hash catches only byte-identical files; a fresh photo of the same receipt is caught by the save-time match instead

**External**:
- the upstream merge, when done, must carry these features over (its `Transaction.items` JSON column clashes with the `items` relation name); see `d:\tmp\claude-tmp\claude\405c238ef870330d\ff5cc1cc-0948-4ec0-afc9-577f9c5048dd\scratchpad\review-upstream-merge.md` (scratchpad, may be cleared)
