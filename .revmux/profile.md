# TaxHacker (me-mods fork)

## What it is
- self-hosted receipt and transaction tracker: Next.js 15 App Router, Prisma 6, Postgres 17, run on Podman (never Docker)
- single user in `SELF_HOSTED_MODE` (no login); the DB and `data/uploads` hold the owner's only copy of scanned receipts
- receipts are analysed by an LLM (Anthropic default, OpenAI optional); results land in Unsorted, the owner saves them as transactions with line items
- fork of vas3k/TaxHacker, far behind upstream on purpose; features are ported by hand, not merged

## What a real failure looks like
- data loss: receipt bytes deleted or orphaned, transactions or line items dropped or overwritten, a restore or rebuild that corrupts rows
- a migration that is not purely additive, or that fails on the live DB
- a stored API key reaching the browser (page HTML, client props, server action results)
- cross-user access, even though there is one user today (actions must scope by `getCurrentUser()`)
- a race that strands rows (transaction without its file, file marked reviewed but unlinked)
- the analysis or save path breaking for real receipts (money must stay integer cents; dates are Auckland calendar days stored as UTC midnight)

## Blast radius
- one household's data on one machine; no other tenants; port 7331 is reachable on the LAN
- daily `pg_dump` sidecar exists, but uploads are host-mounted and not versioned

## Reporting bar
- report defects in executable code, migrations, prompts/schemas sent to the model, and shipped scripts
- skip style nits, naming taste, and "could be refactored" unless it hides a bug
- finding nothing is a valid answer

## Deliberate conventions (do not flag)
- comments are rare, one short lowercase line, only for decisions or workarounds; no JSDoc
- `models/files.ts` and `lib/previews/*` use `import "server-only"`, not `"use server"`, on purpose (exports of "use server" files become callable actions)
- `extra.items` mirrors the `transactionitems` relation for legacy rows; both are written from the same enriched values
- tested logic lives in pure modules under `lib/**` and `ai/**` with `*.test.ts` beside them; components and actions are covered by tsc and live checks
- Vitest 4 (not 5) because `@types/node` is pinned to ^20
- 8 pre-existing lint warnings are known; lint errors must be 0
