# HTML Reports Library

## Overview
- a Reports section that keeps uploaded single-page HTML reports (recommendations made elsewhere: Claude/hdoc
  pages, advisor exports) in one place and makes them easy to find again
- upload one or several `.html` files in the browser, find them by full-text search and tags, open them full
  width in an isolated viewer, rename, tag, replace the file, download, delete
- standalone: no links to transactions, projects or items; Files, Unsorted, AI analysis and the duplicate guard
  for receipts stay untouched
- report files live under the user's uploads folder, so the box's daily backup covers them; the in-app backup
  (Settings → Backups) learns about them too, because its restore wipes the uploads folder
- ends with a deploy to the CachyOS box

## Context (from discovery)
- Next.js 15 App Router, Prisma 6 + Postgres, shadcn/ui, Vitest for pure modules under `lib/**`
- patterns to follow: `app/(app)/items/` (layout, loading, actions.ts, `[productKey]` page),
  `app/(app)/files/download/[fileId]/route.ts` (auth + ownership + stream), `models/*.ts`, `lib/files.ts`
  (`FILE_UPLOAD_PATH`, `getUserUploadsDirectory`, `fullPathForFile`), `lib/items/*` (pure module + test beside it)
- `middleware.ts` matcher lists protected paths; `/reports` must be added
- sidebar entries in `components/sidebar/sidebar.tsx` and `components/sidebar/mobile-menu.tsx`
- `next.config.ts` server action body limit is 256 MB, enough for 20 MB files
- in-app backup: `models/backups.ts` `MODEL_BACKUP` (rows as JSON) and `app/(app)/settings/backups/data/route.ts`
  (zips the whole uploads folder); `restoreBackupAction` runs `cleanupUserTables` over `MODEL_BACKUP` and
  `fs.rm` of the user's uploads folder, then restores only files referenced by `File` rows
- box: `ssh 192.168.42.190` (fish shell, run scripts via `bash -s`), checkout `~/taxhacker` on `me-mods`, rootless
  Podman + podman-compose, local image `localhost/taxhacker-memods:latest`, code synced via git bundle,
  backup via `systemctl --user start taxhacker-backup`, migrations run on container start
- no new npm dependency
- helpers to reuse: `sha256Hex` (`lib/files/hash.ts`), `dedupeBatch` (`lib/files/dedupe-batch.ts`), `archivedDate`
  (`lib/items/backup-rows.ts`), the P2002 → duplicate handling in `storeUploadedFiles` (`lib/files/upload.ts`),
  `isEnoughStorageToUploadFile` / `getDirectorySize` (`lib/files.ts`) and the storage recompute in
  `app/(app)/files/actions.ts`, the `path.resolve` + `startsWith(dir + sep)` guard in `unlinkStoredFile`
  (`models/files.ts`)
- `preprocessRowData` in `models/backups.ts` turns `""` into `null` and numeric-looking strings into numbers before
  a row's `restore` runs
- the in-app export names zip entries with `file.replace(userUploadsDirectory, "")`, which yields backslash names
  on Windows; restore lookups then miss (Linux, the box, is fine)

## Development Approach
- **testing approach**: Regular (code first, then tests)
- complete each task fully before moving to the next
- make small, focused changes
- **CRITICAL: every task MUST include new/updated tests** for code changes in that task
  - tested logic lives in pure modules under `lib/reports/` with `*.test.ts` beside them (project rule: no DB in tests)
  - tests cover both success and error scenarios
- **CRITICAL: all tests must pass before starting next task** - no exceptions
- **CRITICAL: update this plan file when scope changes during implementation**
- gates per task: `npm test`, `npm run typecheck:test`, `npm run lint`; `npm run build` at UI tasks and at the end

## Testing Strategy
- **unit tests**: Vitest, pure functions in `lib/reports/*.ts`
- **e2e tests**: the project has none; UI is checked manually (Task 8 and Post-Completion)

## Progress Tracking
- mark completed items with `[x]` immediately when done
- add newly discovered tasks with ➕ prefix
- document issues/blockers with ⚠️ prefix
- update plan if implementation deviates from original scope
- keep plan in sync with actual work done

## Solution Overview
- new `Report` table plus files on disk at `uploads/<email>/reports/<id>.html`
- isolation: the report is never rendered from the app's origin. The raw route answers with
  `Content-Security-Policy: sandbox allow-scripts allow-popups allow-forms allow-modals allow-downloads` (opaque
  origin even when opened in a new tab) and the viewer embeds it in an iframe with the same `sandbox` flags,
  never `allow-same-origin`. Report scripts, charts, print and CSV buttons work; they cannot read app responses
  (CORS) or reach the parent page. The box runs `SELF_HOSTED_MODE=true`, so cookies are not the protection there:
  the opaque origin is. Server actions refuse `Origin: null`
- search: Prisma `contains` with `mode: "insensitive"` on title and search text, OR tag equality; tag chips are
  counted in JS over the user's reports (a personal library stays small)
- duplicates: `@@unique([userId, contentHash])`, same guard as Files
- rejected on purpose: reusing the `File` table (mixes into Unsorted and the analysis), HTML in the DB with
  scripts stripped (breaks interactive reports)

## Technical Details
- **model**
  ```prisma
  model Report {
    id          String   @id @default(uuid()) @db.Uuid
    userId      String   @map("user_id") @db.Uuid
    user        User     @relation(fields: [userId], references: [id], onDelete: Cascade)
    title       String
    filename    String
    path        String
    size        Int
    contentHash String   @map("content_hash")
    tags        String[] @default([])
    searchText  String   @default("") @map("search_text")
    createdAt   DateTime @default(now()) @map("created_at")
    updatedAt   DateTime @updatedAt @map("updated_at")

    @@unique([userId, contentHash])
    @@index([userId, createdAt])
    @@map("reports")
  }
  ```
- **limits**: 20 MB per file; extensions `.html`/`.htm`; search text capped at 200 000 chars; tag ≤ 40 chars,
  ≤ 20 tags; title ≤ 200 chars
- **title**: first `<title>` content, entities decoded, whitespace collapsed; empty → filename without extension
- **search text**: drop `<script>`, `<style>`, `<noscript>`, `<template>`, comments; replace tags with spaces;
  decode named (common set) and numeric entities; collapse whitespace; cap
- **tags**: trim, lowercase, collapse inner whitespace, drop empty, dedupe, cap
- **excerpt**: ~160 chars around the first case-insensitive match of `q` in the search text, with `…` at cut ends;
  null when the match is only in title or tags
- **paths**: stored as posix strings `reports/<id>.html` / `reports/<id>.<stamp>.html`; restored or read paths must
  match `^reports/<uuid>(\.\d+)?\.html$`, and the routes resolve them under the reports directory with the
  `unlinkStoredFile`-style guard
- **upload flow (files one at a time, never `Promise.all`)**: validate → storage check → read bytes → `sha256Hex` →
  `dedupeBatch` within the batch → duplicate check → write `reports/<id>.html` → create row; a P2002 on create is
  `duplicate`; any other row failure removes the written file. Result per file:
  `added | duplicate (existingId) | rejected (reason)`; storage used recomputed once after the batch
- **replace flow**: validate → storage check → hash → refuse if another report has that hash → write
  `reports/<id>.<stamp>.html` → update row (path, size, hash, searchText, filename) → remove old file; on row
  failure remove the new file; storage recomputed
- **delete**: row, then file through the guard; storage recomputed
- **list query**: selects `searchText` only when `q` is set
- **routes**
  - `GET /reports/[id]/raw`: `Content-Type: text/html; charset=utf-8`, the sandbox CSP,
    `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: private, no-store`
  - `GET /reports/[id]/download`: same bytes, `Content-Disposition: attachment` with an ASCII fallback
    `filename="..."` and `filename*=UTF-8''...`
- **in-app backup**: `reports.json` entry appended to `MODEL_BACKUP` (rows keep `id`, since the path depends on it;
  `searchText` is left out and recomputed from the restored bytes); the restore writes back report files from
  `data/uploads/reports/...` in the zip for every restored report row; a row whose file is missing from the zip is
  kept and shows the "file missing" state, like Files; archives without `reports.json` restore no reports (same as
  every other table under "remove existing data"). Export zip entry names become posix so Windows round trips work

## What Goes Where
- **Implementation Steps** (`[ ]` checkboxes): code, tests, docs, box deploy
- **Post-Completion** (no checkboxes): checks the user does in the browser afterwards

## Implementation Steps

### Task 1: Pure report helpers (title, search text, tags, excerpt, upload checks)

**Files:**
- Create: `lib/reports/html.ts`
- Create: `lib/reports/html.test.ts`
- Create: `lib/reports/tags.ts`
- Create: `lib/reports/tags.test.ts`
- Create: `lib/reports/excerpt.ts`
- Create: `lib/reports/excerpt.test.ts`
- Create: `lib/reports/upload.ts`
- Create: `lib/reports/upload.test.ts`

- [x] `html.ts`: `extractTitle(html, filename)` and `extractSearchText(html)` with entity decoding and cap
- [x] `tags.ts`: `normalizeTags(input: string[] | string)` and `countTags(reports)` sorted by count then name
- [x] `excerpt.ts`: `searchExcerpt(text, query)`
- [x] `upload.ts` (imported by the client upload zone too: no `path`, `fs` or `server-only`):
      `checkReportUpload({ name, size })` → ok or reason (extension, size, empty), `reportFilePath(id, stamp?)` as
      a template string, `isValidReportPath(p)` for the `^reports/<uuid>(\.\d+)?\.html$` whitelist; limits as
      constants
- [x] tests: titles (normal, missing, empty, entities, whitespace, fallback), search text (script/style/comment
      dropped, entities, whitespace, cap), tags (trim, case, dupes, empties, caps, counting), excerpt (start, middle,
      end, no match, case), upload checks (good, `.htm`, wrong ext, too large, empty), path whitelist (good, stamped,
      `..`, backslash, absolute, wrong extension)
- [x] run `npm test` and `npm run typecheck:test` - must pass before Task 2

### Task 2: Report table, migration and data access

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/<timestamp>_reports/migration.sql`
- Create: `models/reports.ts`
- Modify: `lib/files.ts`
- ➕ Create: `lib/reports/query.ts`
- ➕ Create: `lib/reports/query.test.ts`

- [x] start the laptop's local Postgres (its containers are stopped since the move to the box)
- [x] add `Report` model and `reports Report[]` on `User`; `npx prisma migrate dev --name reports`, review the SQL,
      then `npx prisma generate` so the client types exist before the typecheck
- [x] `lib/files.ts`: `getUserReportsDirectory(user)` beside the existing directory helpers
- [x] `models/reports.ts`: `getReports(userId, { q, tag })` newest first, `getReportById(id, userId)`,
      `getReportByHash(userId, hash)`, `getReportTags(userId)`, `createReport`, `updateReport`, `deleteReport`
- [x] tests: none for the DB layer (project rule); any query-shaping logic that grows beyond a Prisma call moves
      to `lib/reports/` with a test
- [x] run `npm test`, `npm run typecheck:test`, `npm run lint` - must pass before Task 3

### Task 3: Server actions (upload, replace, edit, delete)

**Files:**
- Create: `app/(app)/reports/actions.ts`
- Modify: `lib/reports/upload.ts`
- Modify: `lib/reports/upload.test.ts`
- ➕ Create: `lib/reports/paths.ts` (`resolveReportPath`, the whitelist + `startsWith(dir + sep)` guard, reused by
  Task 4's routes)
- ➕ Create: `lib/reports/paths.test.ts`
- ➕ Modify: `lib/reports/html.ts` (`capText` exported for the title input), `lib/reports/excerpt.ts` and the
  tests beside them

- [x] `uploadReportsAction(formData)`: files one at a time, `dedupeBatch` within the batch, P2002 → duplicate,
      storage check before each write and one storage recompute after, per-file `added | duplicate | rejected`
      results, `{ success, data, error }`
- [x] `replaceReportAction(formData)`: replace flow; refuses a hash owned by another report; old file removed last;
      storage recompute
- [x] `updateReportAction(formData)`: title (trimmed, non-empty, capped) and tags via `normalizeTags`
- [x] `deleteReportAction(formData)`: row then file through the path guard; a missing file is not an error; storage
      recompute
- [x] move any branching that decides an outcome (e.g. `classifyUpload(check, existingHashOwner, reportId?)`) into
      `lib/reports/upload.ts` and test it: new, duplicate on upload, same file on replace of itself, duplicate of
      another report on replace, rejected
- [x] ➕ (Codex review of b9a9bf5, MINOR) `lib/reports/html.ts`: comments inside script/style raw text no longer
      swallow later visible text; nested `<template>` fully excluded; entity lookup uses own keys only, so
      `&constructor;` stays literal; tests for each
- [x] ➕ (Codex review of b9a9bf5, MINOR) `lib/reports/excerpt.ts`: excerpt boundaries never split a surrogate pair;
      test with emoji at both cut ends
- [x] ➕ (Codex review of b9a9bf5, MINOR) `lib/reports/upload.ts`: `isValidReportPath` keeps `reports/` and `.html`
      case-sensitive, hex either case; tests for `Reports/…` and `….HTML` rejected
- [x] run `npm test`, `npm run typecheck:test`, `npm run lint` - must pass before Task 4

### Task 4: Raw and download routes with isolation headers

**Files:**
- Create: `app/(app)/reports/[reportId]/raw/route.ts`
- Create: `app/(app)/reports/[reportId]/download/route.ts`
- Create: `lib/reports/headers.ts`
- Create: `lib/reports/headers.test.ts`
- Modify: `middleware.ts`
- ➕ Create: `app/(app)/reports/[reportId]/report-file.ts` (shared auth + ownership + guarded read for both routes)

- [x] `headers.ts`: `reportViewHeaders()` and `reportDownloadHeaders(filename)` (ASCII fallback + RFC 5987
      `filename*`, quotes and control chars stripped)
- [x] routes: auth + ownership like the files download route, path checked with `isValidReportPath` and resolved
      under the reports directory with the `startsWith(dir + sep)` guard, 404 when the row or the file is missing
- [x] add `/reports/:path*` to the `middleware.ts` matcher
- [x] tests: view headers contain the sandbox CSP (with modals and downloads) without `allow-same-origin` and
      nosniff; download headers for
      ASCII, Cyrillic, quotes and newline in the filename
- [x] run `npm test`, `npm run typecheck:test`, `npm run lint` - must pass before Task 5

### Task 5: Reports list page with upload, search and tag chips

**Files:**
- Create: `app/(app)/reports/layout.tsx`
- Create: `app/(app)/reports/page.tsx`
- Create: `app/(app)/reports/loading.tsx`
- Create: `components/reports/upload-zone.tsx`
- Create: `components/reports/reports-search.tsx`
- Create: `components/reports/reports-list.tsx`
- Modify: `components/sidebar/sidebar.tsx`
- Modify: `components/sidebar/mobile-menu.tsx`
- ➕ Modify: `components/files/screen-drop-area.tsx` (the global Files drop overlay stays off on `/reports`)
- ➕ Create: `lib/reports/links.ts` (`reportListFilters`, `reportsListHref`, `reportHref`)
- ➕ Create: `lib/reports/links.test.ts`

- [x] layout with the items page padding; server page reads `?q=` and `?tag=`, loads reports and tag counts
- [x] upload zone: drop area + picker (`multiple`, `accept=".html,.htm"`), shows per-file results with a link for
      duplicates, refreshes the list
- [x] search box (debounced, writes `?q=`), tag chips (toggle `?tag=`), rows newest first with title, tags, date,
      size and excerpt; empty state "No reports yet — drop .html files here."
- [x] sidebar and mobile menu entry "Reports" below Items with a `ScrollText` icon (`FileText` is Transactions')
- [x] tests: no new pure logic expected; any formatting helper added (e.g. size) goes to `lib/reports/` with a test
      (size uses the existing `formatBytes`; URL/filter helpers in `links.ts` and `mergeUploadResults` in
      `upload.ts` are tested)
- [x] ➕ (Codex review of b1a2afd, MINOR, confirmed: `contains: "%"` sends `ILIKE '%%%'` and matches all)
      `lib/reports/query.ts`: escape `\`, `%`, `_` in the title/searchText `contains` operands; keep the unescaped
      normalized query for tag equality and excerpts; tests for `%`, `_`, `\`
- [x] ➕ (Codex review of b1a2afd, MINOR) `lib/reports/query.ts`: strip NUL from `q` and `tag` before building
      filters, so Postgres never rejects the parameter; test
- [x] run `npm test`, `npm run typecheck:test`, `npm run lint`, `npm run build` - must pass before Task 6

### Task 6: Report view page

**Files:**
- Create: `app/(app)/reports/[reportId]/page.tsx`
- Create: `app/(app)/reports/[reportId]/loading.tsx`
- Create: `components/reports/report-header.tsx`
- Create: `components/reports/report-tags-editor.tsx`
- ➕ Modify: `lib/reports/links.ts` (`reportRawHref`, `reportDownloadHref`), `lib/reports/tags.ts` (`tagSuggestions`),
  `lib/reports/replace.ts` (`committedAfterError`, `leftoverError`, `unknown` outcome), `models/reports.ts`
  (`getReportUncached` for the re-read after an error) and the tests beside them

- [x] header bar: back, inline-editable title, tags editor with suggestions from `getReportTags`, Replace file (file
      picker → `replaceReportAction`), Download, Open in new tab (raw route), Delete with confirm → back to list
- [x] full-height `<iframe sandbox="allow-scripts allow-popups allow-forms allow-modals allow-downloads"
      src=".../raw">`
- [x] file missing on disk: message in place of the frame, Delete still offered
- [x] tests: none expected beyond Task 1–4 helpers; add one for any new pure helper
- [x] ➕ (Codex review of 94c0e87, MINOR) `app/(app)/reports/actions.ts`: on an uncertain DB outcome (error that is
      not a clean rejection) re-read the row before unlinking, so a committed row never loses its file; a failed
      unlink of a new file is reported, not only logged
- [x] ➕ (Codex review of 94c0e87, MINOR) `app/(app)/reports/actions.ts` upload: process files in order (read → hash
      → check → write → row) keeping only per-hash results, not every file's bytes; one failed read rejects that
      file, not the batch
- [x] ➕ (Codex review of 7e42b7b, MINOR) `lib/reports/html.ts`: numeric references with many leading zeros that
      cross a decode window are decoded like `decodeEntities` does, still linear; test with a padded `&#0…65;`
- [x] ➕ (Codex review of 7e42b7b, MINOR) `lib/reports/html.ts`: a `>` inside a quoted attribute does not end the
      tag (forward-only quote scan); test with `data-label="a > b"`
- [x] run `npm test`, `npm run typecheck:test`, `npm run lint`, `npm run build` - must pass before Task 7

### Task 7: Reports in the in-app backup and restore

**Files:**
- Modify: `models/backups.ts`
- Modify: `app/(app)/settings/backups/actions.ts`
- Modify: `app/(app)/settings/backups/data/route.ts`
- Create: `lib/reports/backup-rows.ts`
- Create: `lib/reports/backup-rows.test.ts`
- ➕ Create: `lib/backups/rows.ts` (`preprocessRowData` moved out of `models/backups.ts` so the tests run it)
- ➕ Create: `lib/backups/upload-entries.ts` and `lib/backups/upload-entries.test.ts` (posix export names, restore
  lookup that also finds the backslash names of older Windows exports, shared by Files and Reports)
- ➕ Modify: `lib/reports/headers.ts`, `lib/reports/headers.test.ts`, `components/reports/reports-search.tsx`,
  `components/files/screen-drop-area.tsx`

- [x] `backup-rows.ts`: `reportToBackupRow(row)` (no `searchText`) and `reportFromBackupRow(json)` that survives
      `preprocessRowData`: `String(...)` on title/filename, backslashes → `/`, `isValidReportPath` or null, tags
      normalised (array or null), `archivedDate` for `createdAt`, `id` kept, `searchText: ""`, `size` a number
- [x] `MODEL_BACKUP`: append a `reports.json` entry using them (any position is cleared by `cleanupUserTables`)
- [x] export: zip entry names as posix relative paths (`path.relative(...).split(path.sep).join("/")`) in
      `data/route.ts`
- [x] restore: after the attachments loop, for each restored report look up `path.posix.join("data/uploads", p)`,
      write it under the reports directory with the guard, recompute `searchText` and `size` from the bytes; a
      report whose file is missing stays (file-missing state); count "Restored reports"
- [x] tests: row round trip, title `"2025"` arriving as a number, `searchText`/tags arriving as `null`, Windows
      backslash path, path outside `reports/` → null, missing/invalid fields
- [x] ➕ (Codex review of 8a22e75, MINOR) `lib/reports/headers.ts`: sanitize the ASCII fallback after NFKD
      (fullwidth quotes become `"`), no percent-triplets in the fallback; test with fullwidth quotes
- [x] ➕ (Codex review of 8a22e75, MINOR) `lib/reports/headers.ts`: bound the filename in both forms (keep the
      extension, valid UTF-8) so Content-Disposition stays small; test with a 2 000-char name
- [x] ➕ (Codex review of d982aac, MINOR) `components/reports/reports-search.tsx`: a tag click cancels the pending
      query debounce (or both go through one pending filter state), so a late timer cannot restore the old tag
- [x] ➕ (Codex review of d982aac, MINOR) `components/files/screen-drop-area.tsx`: entering `/reports` clears drag
      state and counter, and the full-screen overlay is not rendered on `/reports`
- [x] run `npm test`, `npm run typecheck:test`, `npm run lint`, `npm run build` - must pass before Task 8

### Task 8: Verify acceptance criteria
- [x] every Overview item implemented: upload (multi, duplicate, rejected), search by body word, tag filter,
      rename, tags, replace, download, open in new tab, delete, sidebar + mobile entry
- [x] edge cases: non-HTML, > 20 MB, report without `<title>`, Cyrillic filename download, missing file on disk
- [x] local run (`npm run dev` against the local dev DB) with a real hdoc report with charts: scripts run; in the
      frame's console `fetch("/api/currency")` rejects, `parent.document` throws, and a `<form method=post>` to an
      app path changes nothing; Open in new tab behaves the same (the real hdoc pages carry no scripts, so a
      script-drawn canvas + SVG fixture covered the script checks and a real hdoc page covered rendering)
- [x] in-app backup round trip locally (Windows): export, restore, report and its file come back, existing Files too
- [x] ➕ (Codex review of 1b7b839, MINOR) `app/(app)/reports/actions.ts` delete: an error after the delete may have
      committed re-reads the row; if it is gone, remove the file and report success
- [x] ➕ (Codex review of 717901d, MINOR) `components/reports/report-tags-editor.tsx`: tag saves send add/remove
      operations (or the expected previous set) so two tabs editing tags do not silently drop each other's change
- [x] ➕ (Codex review of 717901d, MINOR) `app/(app)/reports/[reportId]/page.tsx`: the iframe keeps a useful minimum
      height and the page scrolls when the header is tall; long unbroken tags wrap
- [x] ➕ found while verifying: the middleware cut request bodies at 10 MB (Next's `middlewareClientMaxBodySize`),
      so a 15 MB report upload and a 20 MB backup restore failed with "Unexpected end of form"; `next.config.ts`
      now sets it to the server actions limit (f384d3e)
- [x] ➕ found while verifying: a restore on Windows stored File paths with backslashes; `restoredFilePath` keeps
      them posix, so the round trip returns identical rows (f384d3e)
- [x] full gate: `npm test`, `npm run typecheck:test`, `npm run lint`, `npm run build`

### Task 9: Update documentation
- [x] README.md: Reports section in the feature list
- [x] CLAUDE.md: note that uploaded HTML is only ever served with the sandbox CSP
- [x] `deploy/box/README.md`: mention reports live under `data/uploads/<email>/reports/`
- [x] ➕ (Codex review of 1c98bac, MINOR) restore: bound decompressed size per report entry (20 MB) and overall
      before writing report files
- [x] ➕ (Codex review of 1c98bac, MINOR) restore: report text fields (title, filename) keep their raw archived
      strings (`"00123"` stays `"00123"`, a literal `"null"` title stays), typed fields normalized explicitly
- [x] ➕ (Codex review of e01e6da/1c98bac) initial upload creates its file exclusively (`wx`), like replace
- [x] ➕ (Codex review of 1c98bac, MAJOR, e5b407a) files.json restore needs a real descendant path and refuses the
      `reports/` subtree; File preview/download send `nosniff` and the report sandbox CSP for anything that is not a
      raster image or PDF; restored report rows start with a placeholder hash and claim the real one only after the
      exclusive write ("Reports not restored" counter); the export lists files over 64 MB in `omittedFiles` and the
      restore warns that the backup is partial

### Task 10: [Final] Deploy to the CachyOS box
- [x] ➕ (Codex review of f384d3e, agreed non-blocking) `next.config.ts`: one-line comment tying
      `middlewareClientMaxBodySize` to `MAX_BACKUP_SIZE`, multipart framing counts toward the cap
- [x] ➕ (Codex review of ef83faa, MINOR) `lib/reports/replace.ts`: definite-rejection list only holds codes that
      prove the statement was refused (drop P2005, P2016, P2023); tests
- [x] ➕ (Codex review of 3d8f88a, MINOR) `models/reports.ts` / actions: a tag add that the 20-tag cap drops after
      rebase returns an explicit "tag limit reached" error instead of success; test the pure part
- [x] ➕ local in-app backup round trip again after e5b407a/a50f6a7 (save DB + uploads first, restore them after)
- [x] ➕ (Codex review of e5b407a, MAJOR, confirmed) report restore: unlink a written report file only after a
      definite outcome (definite rejection code or 0-row conditional update); any other error keeps the file and
      counts it as "could not confirm"; tests
- [x] ➕ (Codex review of e5b407a, MAJOR, confirmed) `lib/files.ts` `fullPathForFile` goes through the guarded
      resolver (`locateStoredFile`), so export, AI attachments and the item hash rebuild never read outside the user
      folder or under `reports/`; restore validates File paths before inserting rows; tests
- [x] ➕ (Codex review of e5b407a, MINOR) restore report budget charges inflated bytes as they stream, discarded
      work included, and stops opening entries once exhausted
- [x] ➕ (Codex review of e5b407a, MINOR) export records read/stat failures in `omittedFiles` too, and the backup
      page copy states the 64 MB per-file limit
- [x] ➕ (Codex review of e5b407a, MINOR) file preview: the `image/unknown` decoder fallback gets the sandbox CSP (or
      a preview error); only verified raster and PDF responses are exempt
- [x] ➕ revmux review round on the branch; fix what survives verification (rounds 04 and 05; NUL/UTF-16 reports,
      tag-limit refusal, pre-existing in-app restore data loss: number-like text, uncategorized transactions, JSON
      nulls, incomplete archives refused before the wipe)
- [x] move this plan to `docs/plans/completed/` and commit on `me-mods`
- [x] on the box: `systemctl --user start taxhacker-backup` and confirm today's folder in
      `~/taxhacker-backups/daily/` is complete (journal ends without error)
- [x] sync code with a git bundle over ssh to `~/taxhacker`, fast-forward `me-mods`
- [x] build the image and recreate the app container with podman-compose; the migration runs on start
- [x] verify on the box (via `ssh -L 7331:127.0.0.1:7331 192.168.42.190`): `/reports` loads, one upload works,
      search finds it, `uploads/<email>/reports/` holds the file; app logs clean

## Post-Completion
*Items requiring manual intervention or external systems - no checkboxes, informational only*

**Manual verification**
- on the phone: list, search and open a report; check the frame scrolls
- after the next 03:00 backup: `~/taxhacker-backups/daily/<day>/data/uploads/*/reports/` contains the reports
