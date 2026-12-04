# Shrink uploaded images to WebP at upload time

## Overview
- images uploaded with the upload button or drag-and-drop are stored as-is, so a 3.5 MB phone photo stays 3.5 MB on disk and in every backup
- the camera button already downscales in the browser (`lib/images/fit.ts`, 2400 px, JPEG 0.85), but the other upload paths do not
- shrink every single-page raster image on the server inside `storeUploadedFiles`, so all upload paths (unsorted upload, drop zone, screen drop, camera, transaction attachments) get the same treatment
- benefit: smaller storage, backups and downloads; EXIF (including GPS) is stripped
- AI analysis payloads do not change: `ai/attachments.ts` already sends the 1800 px WebP preview from `lib/previews/images.ts`

## Context (from discovery)
- files/components involved:
  - `lib/files/upload.ts`: `storeUploadedFiles` reads each entry into a buffer, hashes it, dedupes, writes it and creates the File row; called by `app/(app)/files/actions.ts` and `app/(app)/transactions/actions.ts`
  - `lib/files.ts`: `unsortedFilePath` / `getTransactionFileUploadPath` take the extension from the filename, so a `.webp` name yields a `.webp` path with no change there
  - `models/transaction-items.ts`: `hashUnhashedFiles` hashes stored bytes for File rows whose `contentHash` is null (after a backup restore, or after an orphan gave up its hash in `createFileReplacingStaleHash`)
  - `models/backups.ts`: files.json archives and restores `metadata` as-is, but not `contentHash`
  - `lib/previews/images.ts`: existing sharp usage (rotate, resize fit inside, webp quality 90) for previews
  - `lib/images/fit.ts`: `PHOTO_MAX_EDGE = 2400` shared with the camera button (pure, safe to import from a tested module)
  - `lib/files/serve-headers.ts`: `image/webp` is already an inert preview type
- related patterns: tested logic lives in pure modules with a `*.test.ts` beside them (Vitest); `{ success, data, error }` results in actions
- dependencies: `sharp` ^0.35.5 (already installed); prebuilt sharp decodes AVIF but not HEIC, which the camera button already transcodes in the browser; this laptop runs sharp's wasm build, the box runs native linux-x64

## Development Approach
- **testing approach**: Regular (code first, then tests)
- complete each task fully before moving to the next
- make small, focused changes
- **CRITICAL: every task MUST include new/updated tests** for code changes in that task
- **CRITICAL: all tests must pass before starting next task** - no exceptions
- **CRITICAL: update this plan file when scope changes during implementation**
- run tests after each change
- maintain backward compatibility: existing files are untouched

## Testing Strategy
- **unit tests**: `lib/files/shrink-image.test.ts` drives real sharp on images generated in the test (no fixture files); the source-hash choice gets a pure helper with its own test
- **e2e tests**: the project has none
- `storeUploadedFiles` and `hashUnhashedFiles` touch Prisma and have no unit harness; their wiring is checked by `npm run typecheck:test`, `npm run build` and a manual upload/restore

## Progress Tracking
- mark completed items with `[x]` immediately when done
- add newly discovered tasks with ➕ prefix
- document issues/blockers with ⚠️ prefix
- update plan if implementation deviates from original scope
- keep plan in sync with actual work done

## Solution Overview
- new module `lib/files/shrink-image.ts` exports `shrinkImage(upload)`, which takes `{ buffer, filename, mimetype }` and returns either a WebP version (with `shrunk: true`) or the original unchanged (`shrunk: false`)
- `storeUploadedFiles` calls it only for entries it is about to store (after the dedupe decision), then writes the returned bytes and records the returned filename, mimetype and size
- decisions made with the user: new uploads only (no backfill), always WebP, long edge at most 2400 px
- **`contentHash` stays the hash of the original upload bytes**, not of the stored WebP:
  - re-uploading the same original photo is still recognised as a duplicate, including photos stored before this change
  - dedupe does not depend on sharp/libvips producing byte-identical output across versions
- **the original's hash survives a restore**: a converted row also stores `metadata.sourceHash` (the same original digest). `metadata` is already archived and restored, so after a restore `hashUnhashedFiles` still reads the stored file (an unreadable or missing attachment stays unhashed, as today) and then uses `metadata.sourceHash` instead of the digest of the WebP bytes. Rows without `sourceHash` (older uploads, non-converted files) keep the disk-hash path. `planFileHashes` and its holder rules are unchanged
- fail safe: anything sharp cannot decode, any format outside the list, and any multi-page or animated image keeps the original bytes, name and type

## Technical Details
- eligibility comes from the decoded image, not from the browser-supplied MIME (which can be empty or wrong): `sharp(buffer).metadata()` must succeed with `format` in `jpeg`, `png`, `webp`, `tiff`, or `heif` with AV1 compression (AVIF), and `pages` missing or 1
  - kept as-is: GIF and multi-page/animated input (sharp would keep only the first frame or page), SVG, HEIC, PDF and every non-image
- pipeline: `sharp(buffer).rotate().resize(PHOTO_MAX_EDGE, PHOTO_MAX_EDGE, { fit: "inside", withoutEnlargement: true }).webp({ quality: 85 }).toBuffer()`
  - `.rotate()` with no argument applies EXIF orientation; sharp drops EXIF, ICC and XMP unless `keepMetadata` is called
  - the default `failOn: "warning"` stays: a truncated JPEG then throws and the intact original is kept, where `"error"` would store a half-grey WebP
  - every eligible image becomes WebP, including ones already within 2400 px and the rare one whose WebP is larger than the original; no size-comparison fallback, since that could keep a large original with its GPS data
- filename: `webpName("IMG_1234.JPG")` gives `IMG_1234.webp`; a name with no extension gets `.webp` appended
- File row: `filename` and `mimetype` from the shrink result, `metadata.size` = stored byte length, and `metadata.sourceHash` = original digest when `shrunk`
  - skipped/failed messages keep the original `file.name`, so users see the name they uploaded
  - the analyze form pre-fills the transaction name from `File.filename`, so it now shows `IMG_1234.webp` (cosmetic, accepted)
- `lib/files/shrink-image.ts` must not `import "server-only"`: that package throws when Vitest loads it
- the storage quota check before upload still uses the original sizes; `storageUsed` is recomputed from disk afterwards as today
- errors from sharp are logged with `console.error` and the original is kept; the upload never fails because of shrinking

## What Goes Where
- **Implementation Steps**: shrink module + tests, source-hash helper + rebuild wiring, upload wiring, verification, docs
- **Post-Completion**: deploy to the box, manual upload, OCR and restore checks

## Implementation Steps

### Task 1: Add the image shrink module

**Files:**
- Create: `lib/files/shrink-image.ts`
- Create: `lib/files/shrink-image.test.ts`

- [x] add `webpName(filename)` and the eligibility check on decoded metadata (format list, `pages` ≤ 1)
- [x] add `shrinkImage({ buffer, filename, mimetype })` with the sharp pipeline above, reusing `PHOTO_MAX_EDGE` from `lib/images/fit.ts`; no `server-only` import
- [x] return the original with `shrunk: false` when the input is not eligible or sharp throws
- [x] write tests for the success cases: 4000x3000 JPEG becomes WebP with long edge 2400, `.webp` name, `image/webp` type; a JPEG with EXIF orientation 6 comes out rotated; output carries no EXIF; a small PNG within 2400 px still becomes WebP; a real JPEG uploaded with an empty type is converted
- [x] write tests for the keep-original cases (identical buffer, name and type returned): PDF bytes, a GIF labelled `image/jpeg`, a 2-frame animated WebP, a 2-page TIFF, truncated JPEG bytes; `webpName` cases (upper-case extension, no extension, dotted name)
- [x] run `npm test` and `npm run typecheck:test` - must pass before task 2

### Task 2: Keep the original's hash through restore and rebuild

**Files:**
- Create: `lib/files/source-hash.ts`
- Create: `lib/files/source-hash.test.ts`
- Modify: `models/transaction-items.ts`

- [x] add `sourceHashOf(metadata)` returning `metadata.sourceHash` when it is a 64-character lowercase hex string, otherwise `null`
- [x] in `hashUnhashedFiles`, also select `metadata`; keep the guarded path resolution and file read for every row, then record `sourceHashOf(metadata) ?? sha256Hex(bytes)`; an unreadable file stays unhashed as today
- [x] write tests for `sourceHashOf`: valid hash, missing key, wrong length, upper-case or non-hex string, non-object metadata (`null`, array, string)
- [x] run `npm test` and `npm run typecheck:test` - must pass before task 3

### Task 3: Store the shrunk image in storeUploadedFiles

**Files:**
- Modify: `lib/files/upload.ts`

- [x] after `decision.store` is true, call `shrinkImage` on the entry's buffer, name and type
- [x] pass the shrunk filename to `relativePathFor`, write the shrunk bytes, and record the shrunk filename, mimetype, `metadata.size`, and `metadata.sourceHash` when `shrunk`
- [x] keep `contentHash` as the hash of the original bytes (one-line comment saying why); keep `file.name` in skipped/failed entries
- [x] run `npm test`, `npm run typecheck:test` and `npm run lint` - must pass before task 4

### Task 4: Verify acceptance criteria
- [x] ➕ (Codex review of e564fe1, MAJOR; commit this on its own, first) APNG: sharp 0.35 reports an animated PNG as `format: "png"` with no `pages`, so the pipeline keeps only frame 1. In `lib/files/shrink-image.ts`, walk the PNG chunks before the first `IDAT` and keep the original when an `acTL` chunk is present (https://www.w3.org/TR/png-3/#acTL); add a real 2-frame APNG test built in memory (prove the input has `acTL` first)
- [x] ➕ (Codex review of e564fe1, MINOR) in `lib/files/shrink-image.test.ts`, the empty-MIME case must decode the returned bytes and assert WebP format, not only the returned name/type; add a real generated AVIF case alongside the synthetic-metadata one (300x200: AV1 encoding on the laptop's wasm sharp takes seconds at 2400 px)
- [x] a JPEG over 2400 px uploaded through the upload button is stored as `.webp`, long edge 2400, File row type `image/webp`, `metadata.sourceHash` set (checked with a throwaway test replaying `storeUploadedFiles`' hash/shrink/write/row steps on lib modules; the real upload skipped - needs the running app; covered by Post-Completion box check)
- [x] a PDF upload is stored byte-identical with no `sourceHash` (same throwaway test; the real upload skipped - needs the running app; covered by Post-Completion box check)
- [x] uploading the same original photo twice is reported as a duplicate (same throwaway test via `uploadDecision`/`dedupeBatch`, plus the restore path `sourceHashOf ?? sha256Hex`; the real upload skipped - needs the running app and database; covered by Post-Completion box check)
- [x] the stored WebP previews in the file view and analyses with the configured provider (code path read: `image/webp` goes through `generateFilePreviews` -> `resizeImage` and is an inert serve type; the preview pipeline ran on a stored WebP in the throwaway test; the real view and analysis skipped - needs the running app and an AI provider; covered by Post-Completion box check)
- [x] run full test suite: `npm test`
- [x] run `npm run build` (ran `npx next build`: the script's `prisma migrate deploy` needs a database, which is not running here)

### Task 5: [Final] Update documentation
- [x] ➕ (Codex review of fffba43, MINOR) converted rows share the original's digest, not the stored bytes: say "duplicate upload" instead of "same bytes" in the rebuild result label (`lib/items/rebuild.ts`, "Files with the same bytes as another file (left unhashed)") and on the backups page (`app/(app)/settings/backups/page.tsx`, "Files with the same bytes as another file:"); update any test asserting the old label
- [x] ➕ (Codex review of cec77e7, MINOR) `storeUploadedFiles` keeps every original buffer of the batch alive while sharp runs: hash each `File` without keeping its buffer (keep only the hash and the `File` through `dedupeBatch` and the bulk lookup), then read it again with `file.arrayBuffer()` during its own store turn; duplicate reporting unchanged
- [x] add one line to `CLAUDE.md` under React & Next.js: uploaded single-page raster images are stored as WebP (2400 px max) by `storeUploadedFiles`; `contentHash` and `metadata.sourceHash` hold the original upload's digest
- [x] move this plan to `docs/plans/completed/` (done by the orchestrator after the review round)

## Post-Completion
*Items requiring manual intervention or external systems - no checkboxes, informational only*

**Manual verification**:
- deploy to the CachyOS box (git bundle over ssh, build, recreate the app), upload a ~3.5 MB phone photo through the upload button, check the stored file size under the user's uploads directory and run an analysis on it (native sharp, unlike the laptop's wasm build)
- OCR spot-check: analyse a receipt with small print after conversion and compare the extracted totals and line items with the original
- restore check on a scratch copy: back up, restore, run the item rebuild, then re-upload the same original photo and confirm it is reported as a duplicate

**Acceptance criteria**:
- new single-page raster uploads (JPEG, PNG, WebP, TIFF, AVIF) are stored as WebP no larger than 2400 px on the long edge, EXIF-rotated and without metadata
- GIF, multi-page/animated, non-raster and undecodable uploads are stored unchanged
- duplicate detection of a re-uploaded original works as before, including after a backup restore and item rebuild
- existing stored files are not touched
