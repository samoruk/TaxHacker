# Anthropic provider, "Analyze all" and uncertain-field prompts

## Overview
- add Anthropic (Claude) as a second LLM provider for receipt/invoice analysis, chosen per user in LLM settings; OpenAI path stays as it is
- add an "Analyze all" button on the Unsorted page that analyzes every unsorted file, 3 at a time, filling each form for review (no auto-save)
- the model reports which header fields it is unsure about (merchant, date, total, ...) with a short reason; the form highlights them so the user confirms before saving. Line items are never flagged
- base: `me-mods` branch (upstream merge is out of scope)

## Context (from discovery)
- `ai/analyze.ts`: single OpenAI call (`openai.responses.create`, `gpt-4o-mini`, strict `json_schema`), returns `{ output, tokensUsed }`
- `ai/schema.ts`: `fieldsToJsonSchema(fields)` builds the schema from DB fields; `items` replaced by a fixed line-item array schema
- `app/(app)/unsorted/actions.ts`: `analyzeFileAction(file, settings, fields, categories, projects)` server action; resolves `settings.openai_api_key || config.ai.openaiApiKey`; decrements `tokenBalance`
- `components/unsorted/analyze-form.tsx`: per-file client form; `startAnalyze` calls the server action and merges non-empty fields into form state; `items` stored as JSON string
- `components/settings/llm-settings-form.tsx` + `forms/settings.ts`: settings are free key/value rows (`models/settings.ts`), validated by `settingsFormSchema`
- `app/(app)/unsorted/page.tsx`: shows a "ChatGPT API Key is required" alert when `openai_api_key` is empty
- `lib/config.ts`: `ai.openaiApiKey` from env
- no test framework in the project; verification = `npx tsc --noEmit`, `npm run lint`, live checks in the podman container
- Next.js server actions invoked from the client run one at a time, so real concurrency for "Analyze all" needs a route handler (upstream hit the same thing, see upstream #179)

## Development Approach
- **testing approach**: typecheck + lint after each task, live check at the end (user choice; no test framework exists and none is added)
- complete each task fully before moving to the next; small focused changes
- update this plan when scope changes during implementation
- keep OpenAI behaviour unchanged for users who never touch the new settings

## Testing Strategy
- `npx tsc --noEmit` and `npm run lint` after every task; record the baseline error count first and do not add new errors
- live: rebuild the podman image, analyze one unsorted receipt with Anthropic, then "Analyze all"; one receipt with OpenAI to confirm no regression
- dev servers before Task 8 bind to loopback only: `npx next dev -p 7332 --hostname 127.0.0.1` (plain `next dev` listens on all interfaces)

## Progress Tracking
- mark completed items with `[x]` immediately when done
- add newly discovered tasks with ➕ prefix
- document issues/blockers with ⚠️ prefix

## Solution Overview
- provider settings stored as ordinary setting rows: `llm_provider` (`openai` | `anthropic`, default `openai`), `anthropic_api_key`, `anthropic_model` (default `claude-opus-5-5`); env fallback `ANTHROPIC_API_KEY`
- one resolver `getLLMConfig(settings)` returns `{ provider, apiKey, model }`; every place that checks "is a key set" uses it
- `analyzeTransaction` dispatches on provider; Anthropic call lives in its own file using the official `@anthropic-ai/sdk`
- analysis moves from the server action into a shared server function `analyzeUnsortedFile(user, fileId)` that loads settings/fields/categories/projects itself; a POST route handler exposes it so the browser can run 3 in parallel; the old server action is removed
- "Analyze all" = one queue scoped to the Unsorted page (React context provider, max 3 in flight) with per-file state; manual "Analyze" clicks and "Analyze all" use the same enqueue path (no DOM queries or synthetic clicks); re-clicks while queued/running are no-ops, a slot is released on failure, failed files can be retried, queued (not running) jobs are dropped when the page unmounts
- existing bug fixed on the way: the Unsorted form keeps analyzed line items only in React state and has no `items` input, so a save from Unsorted stores no items (`saveFileAsTransactionAction` falls back to `[]`). Adding a hidden `items` JSON input plus a read-only items list fixes it; `items` is an extra field, so the save writes both `extra.items` (what the edit screen reads) and the `transactionitems` rows
- uncertainty: the schema gets an extra required `_uncertain_fields` array of `{ field, reason }` (leading underscore: `codeFromName` slugifies with trim, so no custom field code can ever collide; `[]` means no flags) where `field` is an enum of the header fields the user actually sees and checks: prompted, `isVisibleInAnalysis`, and not `items`/`name`/`description`/`text` (generated summaries or hidden); today that is merchant, issuedAt, total, currencyCode, categoryCode, projectCode. If that list is empty the property is left out (never `enum: []`). The form shows flags as a short list above Save ("AI is unsure: Merchant — logo cut off"), so a flag on a blank or absent control (e.g. no project select) stays visible; each entry has a dismiss (accept as is), and editing the field clears it. Flags never block saving
- the existing `ai/schema.ts` crash when there is no prompted `items` field (it dereferences `properties.items`) is fixed in the same task: the items schema is added only when the field exists and is prompted, built fresh per call
- `AnalyzeForm` stops receiving the full settings map (it currently ships the API keys to the browser); it gets only the defaults it renders
- token accounting uses the serving response's `usage` (input + output); a refusal fallback's declined attempt is not added
- `"use server"` boundaries: `lib/analyze-file.ts` must NOT be a `"use server"` module (it takes a `user` argument and would become a client-callable action with a spoofable user); `ai/analyze.ts` drops `"use server"` since only server code calls it; `ai/llm-config.ts` must not be imported by client components, so the default model lives in a plain constant file the settings form can import

## Technical Details
- Anthropic request (non-streaming, `client.beta.messages.create`):
  - `model`: `anthropic_model` setting, default `claude-opus-5-5`; `max_tokens: 16000`
  - `output_config: { effort: "medium", format: { type: "json_schema", schema } }` (Opus 5.5 effort default is `medium`, set explicitly; thinking is always on and not configured)
  - `betas: ["server-side-fallback-2026-07-01"]`, `fallbacks: "default"` so a safety decline re-runs on a fallback model instead of failing
  - content: one `image` block per preview (`source: { type: "base64", media_type, data }`) followed by the prompt `text` block; only `image/jpeg|png|gif|webp` are sent, anything else (e.g. the `image/unknown` fallback in `lib/previews/images.ts`) returns a readable "unsupported file type for Anthropic" error instead of an API 400
  - `max_tokens: 16000` may truncate 4-page invoices (schema requires full `text` + items, thinking always on); Task 7 live-checks a multi-page PDF and switches to streaming + `finalMessage()` with a higher cap only if it truncates
  - beta/fallback/effort parameter shapes are checked against the installed SDK types in Task 2 (tsc), not assumed
  - check `stop_reason`: `refusal` → error "model declined", `max_tokens` → error "response truncated"; otherwise `JSON.parse` the first `text` block
  - `tokensUsed` = `usage.input_tokens + usage.output_tokens`
  - errors: typed SDK classes (`AuthenticationError` → "Anthropic API key is invalid", `RateLimitError` → "rate limited, retry", other `APIError` → status + message)
- schema addition (shared by both providers; strict-mode compatible):
  ```json
  "_uncertain_fields": { "type": "array", "items": { "type": "object",
    "properties": { "field": { "type": "string", "enum": ["merchant", "issuedAt", "total", "..."] },
                    "reason": { "type": "string" } },
    "required": ["field", "reason"], "additionalProperties": false } }
  ```
  prompt gets one appended instruction: list a header field only when the document is ambiguous or unreadable for it; never list line items
- route: `POST /unsorted/analyze` body `{ fileId }` → `ActionState<AnalysisResult>` JSON; covered by the existing `/unsorted/:path*` middleware matcher; ownership checked server-side; rejects requests that are not `Content-Type: application/json` (forces a CORS preflight, so another site cannot burn API tokens in self-hosted mode); the client checks `res.ok` and the JSON content-type before parsing (an auth redirect returns HTML)
- `AnalysisResult.output` widens from `Record<string, string>` to `Record<string, unknown>` with a typed `_uncertain_fields?: { field: string; reason: string }[]`; `_uncertain_fields` is stripped from the fields merged into the form and kept in separate form state
- form merge becomes functional (`setFormData(prev => ({ ...prev, ...fields }))`): a form queued by "Analyze all" can wait minutes, and the current code would overwrite anything typed meanwhile
- a form counts as busy (button disabled) from the moment it is queued, so "Analyze all" plus a manual click cannot queue the same file twice

## What Goes Where
- Implementation Steps: code in this repo, typecheck/lint, image rebuild and live checks
- Post-Completion: entering the Anthropic key in the running app, cost observation

## Implementation Steps

### Task 0: Stop Edit saves from wiping line items (existing data-loss bug)

**Files:**
- Modify: `models/transactions.ts`
- Modify: `components/transactions/edit.tsx`

All 42 restored transactions keep their items only in `extra.items` (the `transactionitems` table is empty). The Edit form has no items input, and `updateTransaction` replaces `extra`, so saving any of them from Edit deletes its items today.

- [x] back up first: `pg_dump` of the live DB into `data/backups/` before touching anything (`data/backups/pre-task0-items-20261128.dump`)
- [x] `updateTransaction`, no-items branch: inside one interactive `prisma.$transaction`, read the row by `{ id, userId }` and carry forward only its `extra.items` (even if the user has no `items` field row); other custom fields keep replacement semantics
- [x] explicit `items` branch (including `[]`): also write the same items into `extra.items`, so an intentional clear cannot reappear through the Edit fallback
- [x] widen `getTransactionById`'s return type and Edit's prop type to include the `items` relation (already loaded at runtime); Edit renders the relation when it has rows, else `extra.items`
- [x] note: `models/transactions.ts` already has the user's uncommitted `updateTransaction` change; build on it, don't revert it (it was already committed in 0dcf9d4; built on it)
- [x] note (out of scope): backup ZIPs carry `extra.items` but not the `transactionitems` relation; fine while both are written together
- [x] typecheck + lint, no new errors; live: edit a header on a restored transaction, compare the whole `extra.items` value before and after, reopen Edit and see the items
- baseline (before Task 0): `npx tsc --noEmit` 0 errors; `npm run lint` 12 errors + 3 warnings. After Task 0: 0 / 11 errors + 3 warnings (fixed the missing `key` in Edit)

### Task 1: Provider settings and resolver

**Files:**
- Modify: `package.json`, `package-lock.json`
- Modify: `lib/config.ts`
- Modify: `forms/settings.ts`
- Create: `ai/llm-config.ts`
- Create: `ai/llm-defaults.ts`

- [x] record baseline: `npx tsc --noEmit` and `npm run lint` error counts (see Task 0: 0 / 11 errors + 3 warnings)
- [x] `npm install @anthropic-ai/sdk` (resolved 1.12.0 under the npm `before` cutoff; zod bumped 3.24.2 -> 3.25.76 as its peer)
- [x] add `ai.anthropicApiKey: env.ANTHROPIC_API_KEY` to `lib/config.ts`
- [x] add `llm_provider` (enum openai|anthropic), `anthropic_api_key`, `anthropic_model` to `settingsFormSchema`
- [x] `ai/llm-defaults.ts`: plain constants (`DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-5"`, provider list), safe for client import
- [x] create `getLLMConfig(settings)` (server-only, reads `lib/config`) returning `{ provider, apiKey, model }`
- [x] typecheck + lint, no new errors (tsc 0; lint 11 errors + 3 warnings, same as baseline)

### Task 2: Anthropic analysis path

**Files:**
- Create: `ai/anthropic.ts`
- Modify: `ai/analyze.ts`
- Modify: `app/(app)/unsorted/actions.ts`
- Modify: `models/transactions.ts`, `components/transactions/edit.tsx`, `components/transactions/transaction-items-table.tsx` (fix-first only)

- [x] ➕ fix-first (Codex review of 1533d34, own commit before the task work): in `updateTransaction`'s no-items branch replace the plain `findUnique` with a locking read inside the same `tx` (`tx.$queryRaw` … `SELECT extra FROM transactions WHERE id = … AND user_id = … FOR UPDATE`), then write through `tx`; the explicit-items branch needs no lock
- [x] ➕ fix-first: Edit renders the items table outside the `extraFields` loop whenever relation rows or `extra.items` exist (not only when an `items` custom field exists), and the custom-input loop skips `items`
- [x] ➕ fix-first: `TransactionItems2` takes the transaction's currency instead of hardcoded NZD; one-line comment that both the relation and `extra.items` store money in cents (verified against the restored data: item totals sum to the transaction total)
- [x] create `analyzeWithAnthropic(prompt, schema, attachments, apiKey, model)` per Technical Details, including the media-type check
- [x] `analyzeTransaction` takes the `getLLMConfig` result and dispatches; OpenAI body unchanged apart from the signature; drop `"use server"`; widen `AnalysisResult.output`
- [x] `analyzeFileAction` passes `getLLMConfig(settings)`; missing-key error names the active provider (keeps tsc green until Task 5 replaces the action)
- [x] typecheck + lint, no new errors (tsc 0; lint 11 errors + 3 warnings, same as baseline; request params checked offline against the SDK with a mocked fetch)

### Task 3: Uncertain header fields in schema and prompt

**Files:**
- Modify: `ai/schema.ts`
- Modify: `ai/prompt.ts`
- Modify: `ai/anthropic.ts`, `components/transactions/transaction-items-table.tsx` (fix-first only)

- [x] ➕ fix-first (Codex review of 14cb15f, own commit): Haiku models have no server-side refusal fallback, and the model is user-configurable, so send `betas` + `fallbacks` only when the model is not a `claude-haiku-*` model; a Haiku refusal then returns the normal "model declined" error (1cc2166; mocked fetch: opus sends the beta header + `fallbacks`, haiku sends neither)
- [x] ➕ fix-first (Task 2 report): Edit's items table must not throw when both the transaction currency and the default-currency setting are empty; fall back to no currency symbol or a safe default (done in `transaction-items-table.tsx`: empty or unknown code → plain `0.00` number)
- [x] add required `_uncertain_fields` to `fieldsToJsonSchema`, enum per Solution Overview, omitted when the enum would be empty
- [x] fix the missing-`items` crash: only add the items schema when a prompted `items` field exists
- [x] append the uncertainty instruction in `buildLLMPrompt` (header fields only, never line items)
- [x] confirm the settings page "Current JSON Schema" card shows the new property (ran `fieldsToJsonSchema` on the live DB fields: enum = merchant, issuedAt, projectCode, categoryCode, total, currencyCode; every object has `additionalProperties: false` and all properties required)
- [x] typecheck + lint, no new errors (tsc 0; lint 11 errors + 3 warnings, same as baseline)

### Task 4: Shared analyze function and route handler

**Files:**
- Create: `lib/analyze-file.ts`
- Create: `app/(app)/unsorted/analyze/route.ts`
- Modify: `ai/anthropic.ts` or `ai/analyze.ts`, `components/transactions/transaction-items-table.tsx` (➕ items)

- [x] ➕ (Codex MINOR on a012499) reject zero attachments before calling either provider ("no readable pages in this file"), so a PDF whose previews all failed cannot produce a prompt-only, invented extraction (guard at the top of `analyzeTransaction`, before the provider dispatch)
- [x] ➕ (Codex MINOR on b644838) confirm the items-table currency fallback from 1cc2166 also covers non-ISO codes such as the seeded 4-letter DOGE/LINK (Intl throws RangeError for them); if not, show the plain number plus the literal code (it caught the RangeError but dropped the code; now shows `1.50 DOGE`; checked: DOGE/LINK throw, USD formats)
- [x] `analyzeUnsortedFile(user, fileId)` in a plain (not `"use server"`) module: loads the owned, unreviewed file, settings, fields, categories, projects; same logic as `analyzeFileAction`. Settings (provider, key, model, prompt) come from the DB for the authenticated user only; the route accepts nothing from the client but `fileId` (Codex MAJOR on a012499: the old action trusted a client-sent settings map)
- [x] `POST /unsorted/analyze` route: requires `Content-Type: application/json`, validates `fileId` as a UUID, calls it with `getCurrentUser()` (every response is `ActionState` JSON: 415 non-JSON, 400 bad JSON/UUID, 404 unknown/foreign/reviewed file, 200 otherwise incl. analysis failures; live-checked on a loopback dev server, no LLM request made)
- [x] typecheck + lint, no new errors (tsc 0; lint 11 errors + 3 warnings, same as baseline)

### Task 5: Page-scoped analyze queue and form wiring

**Files:**
- Create: `components/unsorted/analyze-queue.tsx`
- Modify: `components/unsorted/analyze-form.tsx`
- Modify: `app/(app)/unsorted/page.tsx`
- Modify: `app/(app)/unsorted/actions.ts`

- [x] `analyze-queue.tsx`: context provider holding per-file state (`idle|queued|running|done|failed`) and results, max 3 in flight, `enqueue(fileId)` / `enqueueAll()`, idempotent while queued/running, slot released on failure, queued jobs dropped on unmount (results are delivered to the form through a per-file `subscribe` listener instead of being kept in state; `enqueueAll` takes idle/failed files from the provider's `fileIds`)
- [x] page wraps the file list in the provider; `AnalyzeForm` gets only the defaults it renders, not the full settings map (`defaults: { type, currencyCode, categoryCode, projectCode }`; live: /unsorted 200 on a loopback dev server, stored API key not found in the HTML)
- [x] form: Analyze button calls `enqueue`; disabled while queued/running; "Queued…" / "Analyzing…"; failed state shows the error and allows retry; fetch parses the body whenever the response is JSON, including 400/404/415 (the route returns `ActionState` JSON with the error text on those), and only falls back to a generic error for non-JSON (e.g. an auth redirect to HTML)
- [x] result merge is functional (`setFormData(prev => …)`) and strips `_uncertain_fields` into separate state
- [x] remove `analyzeFileAction` from `actions.ts` (no callers left)
- [x] typecheck + lint, no new errors (tsc 0; lint 10 errors + 3 warnings, one fewer than baseline: the old `[_, value]` unused var is gone)

### Task 6: Line items and unsure-field review in the Unsorted form

**Files:**
- Modify: `components/unsorted/analyze-form.tsx`
- Modify: `components/transactions/edit.tsx` (➕ item only)

- [x] ➕ (Codex MINOR on 1533d34, `components/transactions/edit.tsx`) custom-field defaults use `value || ""`, so a stored 0 or false is submitted as empty on an ordinary Edit save; use `value ?? ""` (both the state init and the input `defaultValue`)
- [x] hidden `<input name="items">` carrying the JSON so a save keeps the analyzed line items (also fixed `extraFields` filtering items by `name` instead of `code`: the live field is named "Transaction Items", so a text input named `items` showed the raw JSON after analysis and would have duplicated the hidden input; live: 21 forms, 21 `items` inputs)
- [x] plain always-visible read-only items table (not `TransactionItems2`: it hardcodes NZD and runs `formatCurrency`, which divides by 100, while the model returns major units; 12.34 would show as 0.12); display in the form's currency, keep the raw values in the hidden JSON input
- [x] "AI is unsure" list above Save with a dismiss per entry; editing a flagged field clears its entry (all user edits go through one `updateField` that clears that field's flags)
- [x] typecheck + lint, no new errors (tsc 0; lint 9 errors + 3 warnings, one fewer than baseline: the `!isNaN(...) && ...` unused expression is gone; live: /unsorted 200 on a loopback dev server)

### Task 7: Analyze all button, key checks and settings UI

**Files:**
- Create: `components/unsorted/analyze-all-button.tsx`
- Modify: `app/(app)/unsorted/page.tsx`
- Modify: `components/dashboard/welcome-widget.tsx`
- Modify: `components/settings/llm-settings-form.tsx`
- Modify: `.env.example`
- Modify: `ai/llm-config.ts`, `package.json`, `package-lock.json`, `app/(app)/settings/llm/page.tsx`, `ai/anthropic.ts`, `ai/prompt.ts` (➕ items)
- Modify: `components/unsorted/analyze-queue.tsx`, `components/unsorted/analyze-form.tsx`, `models/settings.ts` or a small helper, `app/(app)/settings/page.tsx`, `app/(app)/transactions/[transactionId]/page.tsx`, `components/transactions/new.tsx`, `app/(auth)/self-hosted/page.tsx` (fix-first only)

- [x] ➕ fix-first (Codex MAJOR on 764e669, own commit before the task work): results can be lost when no form is subscribed at completion (status `done`, no data, and `enqueueAll` then skips it). The provider keeps each file's last result with a job id; a form applies a result once per job id on mount and on notify (`resultsRef` + `getResult`; `useAnalyzeJob` tracks the applied job id)
- [x] ➕ fix-first (Codex MAJOR on 764e669): `{ ...prev, ...nonEmptyFields }` still overwrites fields the user edited while the file was queued. Record which fields the user edits after enqueue (Task 6's `updateField` is the single edit path) and skip those keys when merging the result (the job record now carries a `jobId`; edits are recorded per job id, and an unsure flag on a user-edited field is dropped too)
- [x] ➕ fix-first (Codex MINOR on 764e669): `pump` bookkeeping in a `finally`, so a throwing listener cannot leave the slot taken or the batch stalled; result delivery gated on the provider still being mounted
- [x] ➕ fix-first (Codex on 764e669): settings maps passed to client components other than the LLM settings form (`GlobalSettingsForm`, `TransactionEditForm`, `TransactionCreateForm`) go through a helper that drops `*_api_key` entries; the self-hosted setup page stops pre-filling the server `OPENAI_API_KEY` into the input (show "key set on server" instead and leave the input blank)
- [x] `AnalyzeAllButton` calls `enqueueAll()` for every idle or failed file; placed in the Unsorted header, hidden when there are no files (label shows the eligible count, e.g. "Analyze all (21)"; spinner + "Analyzing N…" while busy; the provider now wraps the header too)
- [x] Unsorted alert and dashboard welcome widget use `getLLMConfig(settings).apiKey` (so the env key counts too) and name the active provider (shared `llmProviderName` in `ai/llm-defaults.ts`, also used by `lib/analyze-file.ts`)
- [x] LLM settings: provider select (`FormSelect`), Anthropic key input with console link, model input (default from `ai/llm-defaults.ts`); OpenAI key input stays; provider/key inputs follow the existing `showApiKey` (self-hosted only) rule (model input is blank by default with the default model as placeholder, so a save does not pin it; model input sits with the key inputs under `showApiKey`; outside self-hosted mode the page passes the settings map through `withoutApiKeys`)
- [x] `.env.example`: add `ANTHROPIC_API_KEY=`
- [x] ➕ (Codex MINOR on 14cb15f) provider select's initial value = the provider the server resolves (`getLLMConfig` result passed from the page), so an absent or invalid stored value displays and first-submits the effective provider
- [x] ➕ (Codex MINOR on 14cb15f) `import "server-only"` at the top of `ai/llm-config.ts` (install the `server-only` package with npm) so an accidental client import fails the build (server-only 0.0.1; ⚠️ the install pruned `@img/sharp-win32-x64` from local node_modules because the user npm config has `os=linux`; restored from the lockfile's exact tarball, integrity checked, package files untouched)
- [x] ➕ (Codex note on cc92a83) `POST /unsorted/analyze` responses send `Cache-Control: no-store` (receipt data; Next doesn't cache POST handlers, this is for intermediaries) — `app/(app)/unsorted/analyze/route.ts`
- [x] ➕ (Codex MINOR on 1cc2166) Haiku detection in `ai/anthropic.ts` is case-sensitive `startsWith("claude-haiku-")`; compare case-insensitively and match `haiku` anywhere in the id
- [x] ➕ (Codex MINOR on 09a4ccb) uncertainty instruction in `ai/prompt.ts`: replace "list one of" wording with "include an entry for each eligible field that is ambiguous, cut off, or unreadable; return an empty list when confident"
- [x] typecheck + lint, no new errors (tsc 0; lint 9 errors + 3 warnings, same as baseline; live on a loopback dev server: /unsorted 200 with "Analyze all (21)" and no stored key in the HTML; /settings, a transaction page and /dashboard 200 with no stored key; /settings/llm 200, provider select rendered with the resolved provider `openai` (no stored `llm_provider` row), key present there only because the self-hosted key input pre-fills it by design; route answers 415/400/404 with `Cache-Control: no-store`; no Analyze clicked, no settings saved)

### Task 8: Post-live-test fixes

First live round (orchestrator, with the user, image 4279217a3cf7): tsc 0 / lint 9+3; gate empty; Opus analysis of one receipt correct (11 items in major units, one header flag on a cut-off date); "Analyze all" on 21 receipts: 21/21 ok in ~99 s (≈3 in parallel), 15 flagged / 6 confident, no transaction rows written. OpenAI regression not possible (user has no working OpenAI key). After the user saved Settings → LLM the stored `llm_provider` was still `openai` (set to `anthropic` in the DB by the orchestrator); unclear whether the select was changed.

**Files:**
- Modify: `components/unsorted/analyze-queue.tsx`
- Modify: `components/settings/llm-settings-form.tsx`, `app/(app)/settings/llm/page.tsx`, `app/(app)/settings/actions.ts`, `forms/settings.ts`

- [x] ➕ (Codex MINOR on cfe18dc) stale replay: a remounted form replays the previous success while a re-analysis of the same file is running or after it failed; replay only when the cached job id matches the file's current job id (`getResult` returns the cached result only when the file's current job is `done` with the same job id; the status ref now holds the whole job record; not live-checked, it needs a real analysis)
- [x] ➕ (Codex on dd0c7c6, pre-existing) Settings → LLM pre-fills both stored keys as plain text and the page ships the full settings map; self-hosted mode has no per-visitor auth and port 7331 stays reachable from the LAN (user's choice), so anyone who can reach it can read the keys. Show configured/not configured per provider, keep stored values server-side (page receives `withoutApiKeys` settings plus booleans), treat a blank key submit as "unchanged" (the save action currently writes empty strings), explicit "clear key" control per provider (page always passes `withoutApiKeys(settings)` plus a per-provider status `saved|env|none`; key inputs start blank with the status in the label; `saveSettingsAction` trims `*_api_key` values, skips blanks unless `clear_<code>=on`; "Clear the saved key" checkbox only when a key is saved; live: neither stored key nor its first 20 chars in the /settings/llm HTML, a typed key saved trimmed, clear wrote an empty value, the key row restored from the snapshot)
- [x] provider select: verify on a loopback dev server that changing the select and saving actually persists `llm_provider` (inspect the submitted FormData / the row after a save with a throwaway value, then restore `anthropic`); fix if the Radix select does not submit (it submits, no fix needed: headless Edge over CDP with real mouse events changed the select, FormData `llm_provider` followed, a save with blank key inputs stored `openai` and left both keys unchanged, a second UI save back to `anthropic` left the settings table byte-identical to the pre-test snapshot)
- [x] typecheck + lint, no new errors (tsc 0; lint 9 errors + 3 warnings, same as baseline; /unsorted 200 on the loopback dev server)

### Task 9: Persist analysis results per file

Results currently live only in the browser tab; leaving the Unsorted page loses them and re-analysis is billed again (the user lost a 21-receipt Opus batch this way).

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/<timestamp>_file_analysis/migration.sql`
- Modify: `lib/analyze-file.ts`, `models/files.ts`
- Modify: `app/(app)/unsorted/page.tsx`, `components/unsorted/analyze-queue.tsx`, `components/unsorted/analyze-form.tsx`, `components/unsorted/analyze-all-button.tsx`
- Modify: `app/(app)/unsorted/actions.ts`, `models/backups.ts`, `ai/anthropic.ts`, `ai/analyze.ts`, `app/(app)/transactions/[transactionId]/page.tsx` (Codex review of the design)

- [x] `File.analysis Json?` (`@map("analysis")`): `{ output, tokensUsed, provider, model, analyzedAt }` where `model` is the model that actually answered (`response.model` for Anthropic, which can differ from the requested one after a refusal fallback). Item values stay raw major units so Save converts to cents once (`AnalysisResult` now carries `model` from both providers; `FileAnalysis` type + `parseFileAnalysis` in `lib/analyze-file.ts`)
- [x] migration: generate the SQL offline from two datamodel files (`prisma migrate diff --from-schema-datamodel <schema at HEAD> --to-schema-datamodel prisma/schema.prisma --script`; `--from-migrations` needs a shadow DB). The Windows tree lacks Prisma's schema engine, so run it in the existing Linux image with networking off (`podman run --rm --network none -v <repo>/prisma:/work localhost/taxhacker-memods:latest npx prisma migrate diff ...`). Expected output: only `ALTER TABLE "files" ADD COLUMN "analysis" JSONB;`. Never `migrate dev` against the live DB (`20261128054141_file_analysis`, output exactly the expected ALTER; the image entrypoint waits for Postgres, so `--entrypoint npx` and `MSYS_NO_PATHCONV=1` are needed)
- [x] apply it to the live DB before any dev-server check (Prisma selects every scalar column, so the new client fails until the column exists): pg_dump into `data/backups/` first, then `migrate deploy` from a throwaway container on the compose network with the repo's `prisma/` mounted, so `_prisma_migrations` records it. The running app (old image) ignores the extra column (dump `data/backups/pre-task9-migration-20261128.dump`; column present, `_prisma_migrations` row recorded)
- [x] `analyzeUnsortedFile`: eligibility check before the provider call (as now); after a success, persist with `updateMany({ where: { id, userId, isReviewed: false }, data: { analysis } })` so a slow result can't land on a file saved or deleted meanwhile (count 0 = discard, still return the result); await it before returning success; the provider call stays outside any DB transaction. A failed (re-)analysis leaves the previous stored result untouched (`saveFileAnalysis` in `models/files.ts`; a write error is logged and the result still returned)
- [x] `saveFileAsTransactionAction` clears `analysis` (`Prisma.DbNull`) in the same update that sets `isReviewed: true` (the stored output includes the full OCR text; no second copy after Save); delete already removes the row
- [x] Unsorted page passes each form only its validated stored analysis (not the whole File row); `FilePreview` and the transaction page's `TransactionFiles` get File props without `analysis` (`getUnsortedFiles`/`getFilesByTransactionId` use Prisma `omit`, analyses come from a separate `getUnsortedFileAnalyses` select; `FileWithoutAnalysis` type also used by the dashboard unsorted widget)
- [x] form: the stored analysis is a form initializer (applied once on mount through the same field/items/flags normalisation as a live result); live queue results keep their job-id logic; refreshed props never re-apply over an open form's edits (lazy `useState` initialisers through a shared `analysisToFormState`; button reads "Re-analyze with AI" once a result exists)
- [x] queue: one eligibility predicate, used by both the "Analyze all (N)" count and `enqueueAll`: a file is eligible only if it has no stored analysis and no successful live result this session. A failed manual re-analysis of a file that has a stored analysis keeps it ineligible. A successful live result marks the file as stored locally. Per-file "Re-analyze" stays available (`isEligible` in the provider, fed by an `analyzedFileIds` prop plus a session set)
- [x] backups: `models/backups.ts` exports `analysis` for unreviewed files and restores it when present (older ZIPs without the field restore as no analysis)
- [x] typecheck + lint, no new errors; live on a loopback dev server: write a fake stored analysis to one unsorted file (restore it afterwards), check that /unsorted renders that form pre-filled with flags and items, "Analyze all" shows N-1, and the analysis isn't in the HTML of other file previews (tsc 0; lint 9 errors + 3 warnings, same as baseline; live: /unsorted 200, the one form pre-filled with merchant, items table, "AI is unsure" flag and "Re-analyze with AI", "Analyze all (20)" of 21, `storedAnalysis` non-null for that file only, no `analysis` key in any file prop; /dashboard and a transaction page 200; analysis set back to NULL, no transactions written, port 7332 freed)

### Task 10: Task 9 review fixes

**Files:**
- Modify: `models/files.ts`, `lib/analyze-file.ts`, `components/unsorted/analyze-queue.tsx`, `components/unsorted/analyze-form.tsx`, `models/backups.ts`, plus whichever file holds `parseFileAnalysis`
- Modify: `lib/previews/pdf.ts`, `lib/previews/images.ts`, `app/(app)/unsorted/analyze/route.ts` (orchestrator scope addition / result type)

- [x] (Codex BLOCKER on 9089a74, pre-existing on upstream `main`) `models/files.ts` starts with `"use server"`, so every export (`getFileById`, `deleteFile`, `updateFile`, the two new analysis helpers, …) is a browser-callable Server Action taking an arbitrary `userId`. Replace the directive with `import "server-only"`; confirm no client component imports the module; confirm in a fresh `next build` (or the server-action manifest of a dev build) that none of its functions is registered as an action. Check the other `models/*.ts` for the same directive (no other model had it; ➕ orchestrator: `lib/previews/pdf.ts` and `lib/previews/images.ts` were `"use server"` too and registered `pdfToImages`/`resizeImage`, converted the same way; `lib/previews/generate.ts` and the rest of `lib/` have no directive; no `"use client"` file imports any of the three (the two filter components import only a type from `models/transactions`); fresh loopback dev build after compiling /unsorted, /dashboard, /transactions, a transaction page, /settings, /settings/backups and /files/preview/<id> (200, image/webp): the manifest lists 26 actions, all from `app/**/actions.ts` plus `welcome-widget.tsx`, none from `models/`, `lib/previews/` or `lib/analyze-file`)
- [x] (Codex BLOCKER on 9089a74) a failed analysis write is reported as durable success: the queue marks the file done and Analyze all skips it, but a reload shows nothing. Retry the DB write a bounded number of times (no second provider call); if it still fails, return the result flagged `stored: false`, show "result not saved — it will be lost when you leave the page" on that form, and keep the file eligible for Analyze all. Count 0 (file saved or deleted meanwhile) returns an error saying so (3 attempts with 250/500 ms backoff; route/queue carry `AnalyzedFile = AnalysisResult & { stored }`; an unsaved success leaves the file out of the session's analysed set and a `done` status no longer blocks eligibility; a file with an older stored analysis stays ineligible; checked by code reading, no analysis run)
- [x] (Codex on 9089a74) remount baseline: a form that remounts inside the same provider after a successful run and a failed retry starts from the provider's latest committed result (fallback: the server prop); `getResult` stays strict for live delivery (`getLatestResult` in the provider; the form initialiser prefers it over the prop, and `useAnalyzeJob` takes the initial job id so the same result is not applied twice; the "not saved" warning follows the latest result)
- [x] (Codex on 9089a74) restore: only restore `analysis` for unreviewed files, and validate the payload (object, `output` object, `items` an array of objects, `_uncertain_fields` an array of `{field, reason}` strings); skip a malformed draft instead of crashing Unsorted. Apply the same validation in `parseFileAnalysis` (`parseFileAnalysis` is the single validator, used by the page and the restore; header values must be primitives; `items`/`_uncertain_fields` may be absent; live: malformed `items`, a flag without `reason`, and an object header value each render /unsorted 200 with the form not pre-filled and "Analyze all (21)"; a valid draft pre-fills with item, flag and "(20)"; analysis set back to NULL)
- [x] typecheck + lint, no new errors (tsc 0; lint 9 errors + 3 warnings, same as baseline)

### Task 11: revmux round 1 fixes

revmux `me-mods/01-initial` (4/4 sources, 0 critical/major) left six minors; the user chose to fix all six. Full bodies: `.revmux/tasks/me-mods/01-initial/report.md`.

**Files:**
- Modify: `lib/analyze-file.ts`, `components/unsorted/analyze-form.tsx`, `ai/analyze.ts`, `docker-compose.yml`, `README.md` (+ whichever file holds `parseFileAnalysis` / result normalisation)

- [x] (conf 80) a stored or live analysis with an unparseable `issuedAt` (e.g. "unknown") crashes `AnalyzeForm` at `format(new Date(formData.issuedAt))` on every Unsorted load once persisted. Normalise: keep `issuedAt` only when it parses as a date (else drop it, so the field stays empty and can be flagged); guard every `new Date(formData.issuedAt)` formatting in the form (`analysisToFormState`, the one path for live and stored results, drops an `issuedAt` that fails `Date.parse` (the save schema's own check); the exchange-rate title and `FormConvertCurrency` share one memoised date that falls back to today; sweep: no other `new Date(`/`format(` on analysis data in components/unsorted or components/transactions)
- [x] (conf 55) items the model returns can fail the save schema (`forms/transaction-items.ts`: name 1–128, subCategory ≤128, unit ≤50) and Save then shows a raw Zod error. Sanitise items when a result is applied (live and stored): drop items without a name, trim name/subCategory/unit to the save limits, keep numbers as they are (`sanitizeItems` in `analysisToFormState`: drops non-objects and items whose trimmed name is empty, truncates name/description/subCategory/unit, removes non-string values of those keys so the optional save fields pass; limits now come from `ITEM_TEXT_LIMITS` exported by `forms/transaction-items.ts`; the read-only table shows the same sanitised items that Save sends)
- [x] (conf 65) a throwing token debit in `analyzeUnsortedFile` skips the persistence / `stored: false` path and loses the paid result. Persist first, then debit; a failed debit is logged, never thrown (`debitTokens` helper; success path stores then debits, including a discarded count-0 result; failed results still debit any reported tokens as before)
- [x] (conf 90) the OpenAI branch in `ai/analyze.ts` hard-codes `"gpt-4o-mini"`; use `llmConfig.model` (no other model literal left in ai/, lib/, app/, components/ outside `ai/llm-defaults.ts`)
- [x] (conf 80) `db-backup` in `docker-compose.yml`: a failed `pg_dump` leaves `*.dump.tmp` forever; remove the tmp file on failure and include `taxhacker-*.dump.tmp` in the 30-day cleanup (keep `$$` escaping) (`... && mv ... || rm -f "$$f.tmp"`; find pattern `taxhacker-*.dump*`; takes effect at the next compose up)
- [x] (conf 85) README: Anthropic provider, `ANTHROPIC_API_KEY`, Settings → LLM provider/model choice, stored analyses; the self-hosted setup page still asks only for an OpenAI key (feature subsection under 1 plus an `ANTHROPIC_API_KEY` env row)
- [x] typecheck + lint, no new errors (tsc 0; lint 9 errors + 3 warnings, same as baseline; live on loopback dev server: stored analysis with issuedAt "unknown", JPY vs NZD default, total 42.5, an empty-name item and a 60-char unit → /unsorted 200, exchange-rate title rendered with today's date, issuedAt empty, flag kept, hidden items input holds only the named item with unit cut to 50, "Analyze all (20)"; analysis set back to NULL, no transactions written, port 7332 freed)

### Task 12: Verify acceptance criteria
- [x] `npx tsc --noEmit` and `npm run lint`: no errors beyond the baseline (tsc 0, lint 9 errors / 3 warnings = baseline)
- [x] gate before rebuilding: `rg -n '\banalyzeFileAction\b' app ai components lib` finds nothing (the old action trusted client-sent settings and must not ship)
- [x] rebuild: `podman build -t localhost/taxhacker-memods:latest .` and `python -m podman_compose up -d` (image 149b746a76bc, app + db-backup recreated, migration `20261128054141_file_analysis` applied, 42 transactions intact)
- [x] Anthropic: analyze one unsorted receipt; fields and line items fill; Save; `transactionitems` has rows (user saved Farro NZD 81.90: 15 items in both `extra.items` and the relation, summing exactly to the total)
- [x] uncertainty flags on header fields only (21-receipt run with the draft prompt: flags on issuedAt ×9, merchant ×2, never on items)
- [x] a multi-page PDF completes without "response truncated" (skipped - no PDF among the unsorted files)
- [x] "Analyze all": 21/21 Opus analyses, ~3 in parallel (first live round ~99 s), no transaction rows written before Save (failing-file case skipped - no failing file available; queue failure/retry paths covered by Codex harness tests)
- [x] typing into a queued form during "Analyze all" survives (skipped - not observed live; covered by the edited-keys logic and Codex harness test)
- [x] stored analyses: all 20 remaining unsorted files hold an analysis, "Analyze all" no longer offers any file, exactly 21 provider calls in the log (no re-analysis after reopening); saving cleared the saved file's analysis
- [x] Settings → LLM: no key value in the page HTML (checked by orchestrator on the final build); blank save keeps the key and provider change persists (Task 8 headless-browser check)
- [x] OpenAI: switch provider back, analyze one receipt (skipped - user has no working OpenAI key)
- [x] bad Anthropic key gives a readable error in the form (skipped - not exercised live; typed AuthenticationError path checked offline in Task 2)
- [x] ➕ prompt: user chose to apply the draft prompt from `prompt-draft-opus.md` before the final run (backup of the old prompt in `data/backups/prompts-before-opus-draft-20261128.csv`); items sum to the total in 20/20 stored analyses vs 11/42 in the older saved data

### Task 13: [Final] Update documentation
- [x] README: covered by Task 11; re-read against the final behaviour (provider choice, key handling, env vars, setup-page caveat all match)
- [x] move this plan to `docs/plans/completed/`

Known edges left open (Codex on 1b7d4f8): a parseable-but-impossible date such as 2025-04-31 can arrive as an empty date field that needs a manual fix before Save; a malformed imported draft with string item totals renders but fails Save. Pre-existing upstream: settings Server Actions (`app/(app)/settings/actions.ts`) take `userId` from the caller, harmless in single-user self-hosted mode, an IDOR in hosted mode.

## Post-Completion
*Items requiring manual intervention or external systems - no checkboxes, informational only*

**Manual verification**:
- enter the Anthropic key under Settings → LLM and pick Anthropic as provider
- watch cost per receipt on the Anthropic console for the first batch; switch model to `claude-sonnet-5-5` or `claude-haiku-5-5` in settings if Opus is more than needed

**Preconditions**:
- the working tree already has uncommitted changes from earlier work (`models/transactions.ts`, `docker-compose.yml`, `Dockerfile`, `.dockerignore`, backups restore action); decide whether to commit them before implementation starts
