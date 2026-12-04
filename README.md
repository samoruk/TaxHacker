<div align="center"><a name="readme-top"></a>

<img src="public/logo/512.png" alt="" width="320">

# TaxHacker

I'm a small self-hosted accountant app that can help you deal with invoices, receipts and taxes with power of GenAI.<br/><br/>

[![GitHub Stars](https://img.shields.io/github/stars/vas3k/TaxHacker?color=ffcb47&labelColor=black&style=flat-square)](https://github.com/vas3k/TaxHacker/stargazers)
[![License](https://img.shields.io/badge/license-MIT-ffcb47?labelColor=black&style=flat-square)](https://github.com/vas3k/TaxHacker/blob/main/LICENSE)
[![GitHub Issues](https://img.shields.io/github/issues/vas3k/TaxHacker?color=ff80eb&labelColor=black&style=flat-square)](https://github.com/vas3k/TaxHacker/issues)
[![Donate](https://img.shields.io/badge/-Donate-f04f88?logo=githubsponsors&logoColor=white&style=flat-square)](https://vas3k.com/donate/)

**Share TaxHacker**

[![Share on X](https://img.shields.io/badge/-share%20on%20x-black?labelColor=black&logo=x&logoColor=white&style=flat-square)](https://x.com/intent/tweet?text=Check%20out%20TaxHacker%20-%20an%20AI-powered%20assistant%20that%20helps%20you%20manage%20receipts%2C%20checks%2C%20and%20invoices%20with%20ease.&url=https%3A%2F%2Fgithub.com%2Fvas3k%2FTaxHacker)
[![Share on LinkedIn](https://img.shields.io/badge/-share%20on%20linkedin-black?labelColor=black&logo=linkedin&logoColor=white&style=flat-square)](https://www.linkedin.com/sharing/share-offsite/?url=https%3A%2F%2Fgithub.com%2Fvas3k%2FTaxHacker)
[![Share on Reddit](https://img.shields.io/badge/-share%20on%20reddit-black?labelColor=black&logo=reddit&logoColor=white&style=flat-square)](https://www.reddit.com/submit?title=Check%20out%20TaxHacker%20-%20an%20AI-powered%20assistant%20that%20helps%20you%20manage%20receipts%2C%20checks%2C%20and%20invoices%20with%20ease.&url=https%3A%2F%2Fgithub.com%2Fvas3k%2FTaxHacker)

</div>

## 👋🏻 Getting Started

TaxHacker is a self-hosted accounting app for freelancers and small businesses who want to save time and automate expences and income tracking with power of GenAI. It can recognise uploaded photos, receipts or PDFs and extract important data (e.g. name, total amount, date, merchant, VAT) and save it as structured transactions to a table. You can also create your own custom fields to extract with your LLM prompts.

It supports automatic currency conversion on a day of transaction. Even for crypto!

Built-in system of filters, support for multiple projects, import-export of transactions for a certain time (along with attached files) and custom categories, allows you to simplify reporting and tax filing.

![Dashboard](docs/screenshots/title.png)

> \[!IMPORTANT]
>
> This project is still at a very early stage. Use it at your own risk! **Star Us** to receive notifications about new bugfixes and features from GitHub ⭐️

## ✨ Features

### `1` Upload photos or documents to analyze with LLM

https://github.com/user-attachments/assets/3326d0e3-0bf6-4c39-9e00-4bf0983d9b7a

> 🎥 [Watch the video](https://github.com/user-attachments/assets/3326d0e3-0bf6-4c39-9e00-4bf0983d9b7a)

Take a photo on upload or a PDF and TaxHacker will automatically recognise, categorise and store transaction information.

- Upload multiple documents and store in "unsorted" until you get the time to sort them out by hand or with an AI
- Use LLM to extract key information like date, amount, and vendor
- Automatically categorize transactions based on its content
- Store everything in a structured format for easy filtering and retrieval
- Organize your documents by a tax season

TaxHacker recognizes a wide variety of documents including store receipts, restaurant bills, invoices, bank checks, letters, even handwritten receipts.

#### AI provider: OpenAI or Anthropic

Analysis runs on OpenAI (`gpt-4o-mini`) or Anthropic Claude (default model `claude-opus-5-5`). Pick the provider under **Settings → LLM**, paste the key for it there (a saved key is never shown again; leave the field empty to keep it), and for Anthropic optionally set another model name. Keys can also come from the `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` environment variables; a key saved in settings wins. The first-run self-hosted setup page asks only for an OpenAI key, so to use Anthropic set the provider and key in Settings → LLM afterwards.

- **Analyze all** on the Unsorted page analyzes every file that has no result yet, three at a time, and fills each form for review; nothing is saved as a transaction until you press Save
- each analysis result is stored with its file, so leaving the page or reloading keeps the filled forms and does not bill the analysis again; **Re-analyze with AI** runs it once more on purpose, and saving the transaction clears the stored result
- the model flags header fields it is unsure about (merchant, date, total, ...) with a short reason above the Save button; editing the field or dismissing the flag clears it
- **Receipt date order** under Settings → LLM (DD/MM/YYYY by default, or MM/DD, YYYY/MM/DD) tells the model how to read dates and asks for ISO dates back; a date that is not real, in the future, older than three years, or that looks like a swapped day and month is flagged for review

#### AI usage, cost and model choice

- every AI call (analyze, re-extract, Ask AI, compare) is recorded with its input, output and cache tokens and an estimated US$ cost, failed calls included; the cost is fixed when the call runs, so a later price change does not rewrite history
- **AI usage** under Settings → LLM shows this month's calls, tokens, cost and share read from cache, the cost by kind, the last months, and the average tokens and cost per analysis for each model; **Insights** shows the AI cost of the chosen months
- Anthropic prices are built in; **Model prices** under Settings → LLM overrides them or adds a price for a model that has none (OpenAI models start without one and show "no price set" until you enter it)
- with Anthropic, analysis sends the prompt as a cached system block ahead of the images, so an **Analyze all** batch reads the instructions, fields, categories and known products from cache after the first calls; re-extract and compare are sent uncached
- **Compare models** on a transaction with a file reads the receipt again with another model (only providers with a key are offered) and lines up merchant, date, total, currency, item count and items vs total against the saved values, with that call's tokens and cost; it saves nothing but the usage row

#### Line items, prices and duplicates

These features are aimed at grocery receipts and work with line items (the `items` field; new accounts get it with a prompt).

- each line item gets a standard product name, pack size and unit (g, ml or each); the model fills them for new receipts, and a rules parser fills what is missing from the printed name, so a price per kg, L or each can be shown
- **Items** in the sidebar lists every product with times bought, total spent and the best price per kg/L/each by store; a product page shows its purchase history and a per-store summary, and has a Rename form; renaming to an existing name merges the two
- a **Probably due** list on the Items page shows products bought on at least three different days whose usual gap has nearly passed, with the cheapest recent store; products not bought for a long time are listed separately as lapsed
- **Edit…** in the bulk menu of the transactions list sets or shifts the date of the selected transactions (or moves them to another month keeping the day) and sets category, project, merchant or type in one go
- **Export line items (CSV)** in the export dialog writes one row per item with the same filters as the transactions export, including pack and price per kg/L/each
- uploading a file whose bytes are already stored is refused with a link to the existing file; saving a transaction that matches an existing one (same currency, total within a cent, date within a day, similar merchant) shows both and asks "Save anyway" or "Cancel"
- **Take photo** (phones only) opens the camera, downscales the shot in the browser and uploads it straight to Unsorted, so the photo does not stay in the phone's gallery
- **Rebuild item data** under Settings → Backups creates item rows for older transactions that have items only in their extra data, fills missing product names and packs, fills a missing unit price from total ÷ quantity, moves sub-categories onto the fixed list, and hashes old files for the duplicate check; backups now include line items, and a restore runs the rebuild afterwards

#### Item checks and product names

- item sub-categories come from one fixed list (fresh produce, meat & seafood, dairy & eggs, bakery, deli, pantry, frozen, snacks & sweets, drinks, alcohol, household, personal care, baby, health, discount, fees, other); the model is given the list, every save maps older free-text values onto it (unknown ones become "other"), and **Preview sub-category changes** next to Rebuild item data shows the from → to counts before the rebuild changes anything
- the model is asked to list every line, discounts (negative) and fees included, so the items add up to the total; the review form and the transaction page say "Items add up to $X, receipt total $Y, $Z missing/over" when they are more than 2 cents apart
- **Items don't add up** in the transactions list filters shows the saved receipts whose items are off the total by more than $1
- **Re-extract items with AI** on a transaction with a file (highlighted when the items are off the total) reads the receipt again and shows the current and new items side by side, each with its sum against the total; **Accept new items** replaces only the items (other fields stay), **Discard** changes nothing
- **Possible duplicates** on the Items page pairs product names that look like the same product (similar or contained names, same sub-category, compatible pack); **Merge into A/B** moves every purchase to the kept name, **Not the same** hides the pair for good, and a pair whose product is already gone fails instead of renaming
- **Ask AI** there sends the product names to the AI for more pairs, marked "AI"; it only suggests, nothing is merged until you press Merge
- new analyses and re-extracts get up to 300 known product names (most recently bought first), so the model reuses an existing name for the same product

### `2` Multi-currency support with automatic conversion (even for crypto)

![Currency Conversion](docs/screenshots/currency_conversion.png)

TaxHacker automatically converts foreign currencies and even knows the historical exchange rates on the invoice date.

- Automatically detect currency in your documents
- Convert it to your base currency
- Historical exchange rate lookup for past transactions
- Support for over 170 world currencies and 14 popular cryptocurrencies (BTC, ETC, LTC, DOT, etc)!

### `3` Customize any LLM prompt

![Transactions Table](docs/screenshots/transactions.png)

You can customize LLM Prompts for built-in fields, categories, and projects, as well as modify global templates in the application settings. This allows to customize the quality of recognizing specific things to your specific use-cases.

- General prompt template is configurable is settings
- Create custom extraction rules for your specific needs
- Adjust field extraction priorities and naming conventions
- Fine-tune the AI for your industry-specific documents

The whole extraction process is under your contoll all the time!

### `4` Create custom fields, projects, categories

![Custom Categories](docs/screenshots/fields.png)

Adapt TaxHacker to your specific tracking needs. You can create new fields, projects or categories to extract additional information from documents. For example, if you need to save emails, addresses, and any custom information into separate fields, you can do it. Custom fields will be available when exporting too.

- Create unlimited custom fields for transaction tracking
- Automatically extract custom field data using AI
- Include custom fields in exports and reports
- Create new categories or projects to organise your transactions and filter by them

### `5` Flexible data filtering and export

![Data Export](docs/screenshots/export.png)

Once all documents have been uploaded and analyzed, you can view, filter and export your transaction history.

- Filter transactions by time, category, and other features
- Use full-text search by recognized document content
- Export filtered transactions to CSV with attached documents
- Upload your entire income and expense history at the end of the year for your tax advisor to analyze

### `6` Local data storage and self-hosting

![Self-hosting](docs/screenshots/exported_archive.png)

When the app runs on the box setup in [deploy/box/README.md](deploy/box/README.md), the sidebar footer shows the age of the last good daily backup and of the newest copy pulled to a laptop (for example "Backup 3 h · laptop 2 d"), green, amber or red, with the dates in the tooltip. The laptop copy is a Windows scheduled task that pulls and checks each day's backup over ssh; see [deploy/laptop/README.md](deploy/laptop/README.md).

### `7` Reports library for HTML recommendations

**Reports** in the sidebar keeps single-page HTML reports made elsewhere (AI write-ups, advisor exports) in one place.

- upload one or several `.html` files (up to 20 MB each); the same file twice is refused with a link to the copy you have
- find them by full-text search over the page text and by tags; rename, tag, replace the file, download or delete
- a report opens full width in a sandboxed frame (or its own tab): its scripts and charts run, but never with access to the app
- reports are part of Settings → Backups and restore with their files

### `8` Spend insights

**Insights** in the sidebar shows where the money goes, for expenses in the default currency (other currencies are listed as not counted) and Auckland calendar months, over a month range you pick.

- spend, receipts, average and median basket, and a spend-per-month chart
- spend by sub-category and by store; a "not itemised" bar holds each receipt's total minus its line items, so the bars add up to the spend
- price changes on repeat buys: products bought on at least two different days, first vs last price per kg/L/each, with the median change and the biggest moves up and down
- a dashboard card shows this month's spend and receipts against last month and links to Insights

**Settings → Budget** sets one monthly grocery budget and optional budgets per sub-category (empty means no budget).

- the dashboard card shows spend against the monthly budget with a mark where an even pace would be today, the amount left or over, a status (under pace, on pace, ahead of pace, over budget) and the projected month end; each sub-category budget gets its own smaller bar
- Insights draws the budget line on the spend-per-month chart and marks the months over it; with a single month picked, the sub-category bars show their budgets

### `9` Data health

**Data health** in the sidebar lists the data problems on one page, one card per check, each linking to where it is fixed; the sidebar badge counts the open problems.

- problems: items that don't add up to the receipt total, files without a transaction, odd dates (after the day the receipt was added or more than three years before it), files waiting in Unsorted for more than 7 days
- for information: items off the total by up to $1 (the **Items off by up to $1** filter in transactions), merchant spellings of the same store, possible duplicate items, items in "other", and items without a unit price that **Rebuild item data** can fill

## 🛳 Deploying or Self-hosting

TaxHacker can be self-hosted on your own infrastructure for complete control over your data and application environment. We provide a [Docker image](./Dockerfile) and [Docker Compose](./docker-compose.yml) files that makes setting up TaxHacker simple:

```bash
curl -O https://raw.githubusercontent.com/vas3k/TaxHacker/main/docker-compose.yml

docker compose up
```

The Docker Compose setup includes:

- TaxHacker application container
- PostgreSQL 17 database container
- Automatic database migrations
- Volume mounts for persistent data storage

New docker image is automatically built and published on every new release. You can use specific version tags (e.g. `v1.0.0`) or `latest` for the most recent version.

For more advanced setups, you can adapt Docker Compose configuration to your own needs. The default configuration uses the pre-built image from GHCR, but you can still build locally using the provided [Dockerfile](./Dockerfile) if needed.

For example:

```yaml
services:
  app:
    image: ghcr.io/vas3k/taxhacker:latest
    ports:
      - "7331:7331"
    environment:
      - SELF_HOSTED_MODE=true
      - UPLOAD_PATH=/app/data/uploads
      - DATABASE_URL=postgresql://postgres:postgres@localhost:5432/taxhacker
    volumes:
      - ./data:/app/data
    restart: unless-stopped
```

### Environment Variables

Configure TaxHacker to suit your needs with these environment variables:

| Variable | Required | Description | Example |
|----------|----------|-------------|---------|
| `PORT` | No | Port to run the app on | `7331` (default) |
| `UPLOAD_PATH` | Yes | Local directory for uploading files | `./data/uploads` |
| `DATABASE_URL` | Yes | PostgreSQL connection string | `postgresql://user@localhost:5432/taxhacker` |
| `SELF_HOSTED_MODE` | No | Set it to "true" if you're self-hosting the app: it enables auto-login, custom API keys, and more | `false` |
| `DISABLE_SIGNUP` | No | Disable new user registration on your instance | `false` |
| `OPENAI_API_KEY` | No | OpenAI API key for AI features. In self-hosted mode you can set it up in settings too. | `sk-...` |
| `ANTHROPIC_API_KEY` | No | Anthropic API key, used when Settings → LLM provider is Anthropic. In self-hosted mode you can set it up in settings too. | `sk-ant-...` |
| `RESEND_API_KEY` | No | Resend API key for email notifications | `re_...` |
| `RESEND_FROM_EMAIL` | No | Email address to send from | `TaxHacker <hello@taxhacker.app>` |


## ⌨️ Local Development

We use:

- Next.js version 15+ or later
- [Prisma](https://www.prisma.io/) for database models and migrations
- PostgreSQL as a database (PostgreSQL 17+ recommended)
- Ghostscript and graphicsmagick libs for PDF files (can be installed on macOS via `brew install gs graphicsmagick`)

Set up a local development environment with these steps:

```bash
# Clone the repository
git clone https://github.com/vas3k/TaxHacker.git
cd TaxHacker

# Install dependencies
npm install

# Set up environment variables
cp .env.example .env

# Edit .env with your configuration
# Make sure to set DATABASE_URL to your PostgreSQL connection string
# Example: postgresql://user@localhost:5432/taxhacker

# Initialize the database
npx prisma generate && npx prisma migrate dev

# Start the development server
npm run dev
```

Visit `http://localhost:7331` to see your local instance of TaxHacker.

Unit tests use [Vitest](https://vitest.dev/) and cover the pure modules under `lib/` and `ai/`; they need no database:

```bash
# Run the unit tests
npm test

# Type-check the test files (the app build leaves them out)
npm run typecheck:test
```

For a production build, instead of `npm run dev` use the following commands:

```bash
# Build the application
npm run build

# Start the production server
npm run start
```

### Analysis snapshot

A laptop-side tool copies the self-hosted box's transactions and line items into a local SQLite file with ready-made spend and price views, for the `spend-analysis` Claude Code skill. It needs Python 3 (stdlib only) and SSH key access to the box; nothing is installed or changed on the box, and the Postgres session is read-only.

```bash
# Take a snapshot (reuses one younger than 60 minutes from the same host)
python tools/analysis/snapshot.py --max-age-minutes 60

# Run one read-only select over it
python tools/analysis/query.py "select month, sum(amount) from spend_monthly group by month"

# Run its tests
python -m unittest discover -s tools/analysis -p "test_*.py"
```

The file goes to `D:\backups\taxhacker\analysis\taxhacker.sqlite` (`--out` / `--db` to change, `--host` for another box). Only the allow-listed columns in [`tools/analysis/export.sql`](./tools/analysis/export.sql) of the one self-hosted user leave the box: transaction dates, merchants, names, types, totals, currencies, category and project codes, line items, category and project names, the default currency setting, the box's commit and its user count. API keys, every other setting, sessions, files and their paths, AI analysis, OCR text, notes and `extra` never do.

## 🤝 Contributing

Contributions to TaxHacker are welcome and appreciated! Here's how you can help:

- **Bug Reports**: File detailed issues when you encounter problems
- **Feature Requests**: Share your ideas for new features
- **Code Contributions**: Submit pull requests to improve the application
- **Documentation**: Help improve documentation

All work is done on GitHub through issues and pull requests.

[![PRs Welcome](https://img.shields.io/badge/🤯_PRs-welcome-ffcb47?labelColor=black&style=for-the-badge)](https://github.com/vas3k/TaxHacker/pulls)

## ❤️ Donate

If TaxHacker has helped you - help us in return! You donations will support maintainance and development. If you find this project valuable for your personal or business use, consider making a donation.

[![Donate to TaxHacker developers](https://img.shields.io/badge/❤️-donate%20to%20Taxhacker%20devs-f08080?labelColor=black&style=for-the-badge)](https://vas3k.com/donate/)

## 📄 License

TaxHacker is licensed under the MIT License - see the [LICENSE](https://github.com/vas3k/TaxHacker/blob/main/LICENSE) file for details.
