import argparse
import base64
import json
import math
import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unicodedata
from contextlib import closing
from datetime import datetime, timezone
from pathlib import Path

from subcategories import JS_WHITESPACE_CHARS, collapse_whitespace, normalize_sub_category

DEFAULT_HOST = "192.168.42.190"
DEFAULT_OUT = Path(r"D:\backups\taxhacker\analysis\taxhacker.sqlite")
TAKEN_AT_FORMAT = "%Y-%m-%dT%H:%M:%SZ"
# bump when tables or views change, so --max-age-minutes never reuses a file built by older code
SCHEMA_VERSION = 3
EXPORT_SQL = Path(__file__).with_name("export.sql")
DB_CONTAINER = "taxhacker_postgres_1"
HEREDOC = "TAXHACKER_EXPORT_SQL"
SSH_TIMEOUT_SECONDS = 120
REQUIRED_KEYS = (
    "box_commit", "users", "self_hosted", "default_currency", "counts", "transactions", "items", "categories",
    "projects",
)
ARRAY_KEYS = ("transactions", "items", "categories", "projects")


class SnapshotError(Exception):
    pass


def box_script(sql: str) -> str:
    sql = sql.replace("\r\n", "\n").replace("\r", "\n").strip("\n")
    if any(line.strip() == HEREDOC for line in sql.split("\n")):
        raise ValueError(f"the SQL must not contain the heredoc terminator {HEREDOC}")
    lines = [
        "set -euo pipefail",
        # a missing checkout only loses the label, never the snapshot
        'commit=$(git -C ~/taxhacker rev-parse --short HEAD 2>/dev/null || echo unknown)',
        f"podman exec -i -e PGOPTIONS='-c default_transaction_read_only=on' -e PGCLIENTENCODING=UTF8 {DB_CONTAINER} "
        f'psql -X -q -tA -v ON_ERROR_STOP=1 -U postgres -d taxhacker -v commit="$commit" <<\'{HEREDOC}\'',
        sql,
        HEREDOC,
    ]
    return "\n".join(lines) + "\n"


# the login shell on the box is fish, so the bash script travels base64-encoded inside one single-quoted word
def box_command(script: str) -> str:
    encoded = base64.b64encode(script.replace("\r", "").encode("utf-8")).decode("ascii")
    return f"bash -c 'eval \"$(printf %s {encoded} | base64 -d)\"'"


# Git's ssh may come first on PATH and does not use the Windows agent
def ssh_binary() -> str:
    openssh = Path(os.environ.get("SystemRoot", r"C:\Windows")) / "System32" / "OpenSSH" / "ssh.exe"
    if openssh.is_file():
        return str(openssh)
    return shutil.which("ssh") or "ssh"


def run_sql(host: str, sql: str, timeout: float = SSH_TIMEOUT_SECONDS) -> bytes:
    # ssh would read a leading dash as an option, e.g. -oProxyCommand=...
    if not host or host.startswith("-"):
        raise SnapshotError(f"invalid host {host!r}")
    command = box_command(box_script(sql))
    argv = [ssh_binary(), "-n", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", host, command]
    try:
        result = subprocess.run(argv, stdin=subprocess.DEVNULL, capture_output=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise SnapshotError(f"ssh to {host} timed out after {timeout:g} s") from None
    except OSError as error:
        raise SnapshotError(f"cannot start ssh: {error}") from None
    if result.returncode != 0:
        stderr = result.stderr.decode("utf-8", errors="replace").strip()
        raise SnapshotError(f"ssh to {host} failed with exit code {result.returncode}: {stderr or '(no stderr)'}")
    return result.stdout


def parse_export(stdout: bytes) -> dict:
    # messages name sizes and keys only: the output holds the user's rows
    try:
        text = stdout.decode("utf-8")
    except UnicodeDecodeError:
        raise SnapshotError(f"box output is not UTF-8 ({len(stdout)} bytes)") from None
    try:
        document = json.loads(text)
    except json.JSONDecodeError:
        raise SnapshotError(f"box output is not one JSON document ({len(stdout)} bytes)") from None
    if not isinstance(document, dict):
        raise SnapshotError("box output is not a JSON object")
    users = document.get("users")
    if "users" in document and (type(users) is not int or users != 1):
        raise SnapshotError(f"expected exactly 1 user on the box, found {users if type(users) is int else '?'}")
    if "self_hosted" in document and document["self_hosted"] is not True:
        raise SnapshotError("the one user on the box is not the self-hosted user taxhacker@localhost; nothing exported")
    missing = [key for key in REQUIRED_KEYS if key not in document]
    if missing:
        raise SnapshotError(f"box output is missing keys: {', '.join(missing)}")
    if not isinstance(document["counts"], dict):
        raise SnapshotError("box output key counts is not an object")
    wrong = [key for key in ARRAY_KEYS if not isinstance(document[key], list)]
    if wrong:
        raise SnapshotError(f"box output keys are not arrays: {', '.join(wrong)}")
    for key in ARRAY_KEYS:
        for index, row in enumerate(document[key]):
            if not isinstance(row, dict):
                raise SnapshotError(f"box output {key} row {index} is not an object")
    return document


def fetch(host: str) -> dict:
    try:
        sql = EXPORT_SQL.read_text(encoding="utf-8")
    except UnicodeDecodeError:
        raise SnapshotError(f"{EXPORT_SQL.name} is not UTF-8") from None
    return parse_export(run_sql(host, sql))


SCHEMA = """
create table transactions (
  id text primary key not null,
  day text,
  issued_at text,
  merchant text,
  merchant_key text not null,
  name text,
  type text,
  total_cents integer,
  currency text,
  currency_norm text not null,
  category text,
  project text
);
create table items (
  id text primary key not null,
  transaction_id text not null,
  name text,
  product_name text,
  product_key text not null,
  sub_category text,
  sub_category_norm text not null,
  quantity real,
  unit text,
  unit_price_cents integer,
  total_cents integer,
  pack_size real,
  pack_unit text
);
create table categories (code text primary key not null, name text);
create table projects (code text primary key not null, name text);
create table snapshot (
  schema_version integer not null,
  taken_at text not null,
  host text not null,
  box_commit text,
  currency text not null,
  transactions integer not null,
  items integer not null,
  categories integer not null,
  projects integer not null
);
create index items_transaction on items (transaction_id);
create index items_product on items (product_key);
create index transactions_day on transactions (day);
"""

# sqlite's default trim strips only spaces; the views trim the JS trim() set, as normalize_currency does
TRIM_CHARS = f"char({', '.join(str(ord(char)) for char in JS_WHITESPACE_CHARS)})"


# every double from 2^52 up is integral, and cast() saturates at 2^63
MIN_INTEGRAL = 4503599627370496.0
MAX_FINITE = 1.7976931348623157e308


# Math.round for a value >= 0: sqlite round() adds 0.5 first, so 0.49999999999999994 becomes 1
def js_round(expr: str) -> str:
    return (
        f"(case when abs({expr}) >= {MIN_INTEGRAL!r} then {expr}"
        f" else cast({expr} as integer) + ({expr} - cast({expr} as integer) >= 0.5) end)"
    )


def display_spelling(expr: str) -> str:
    return f"nullif(trim(coalesce({expr}, ''), {TRIM_CHARS}), '')"


# spend.ts counted(): currency compared after null to empty, trim and uppercase on both sides, done once in Python
COUNTED = """
  select t.id, t.day, substr(t.day, 1, 7) as month, t.issued_at, t.merchant, t.merchant_key, t.category,
    t.total_cents
  from transactions t cross join snapshot s
  where t.type = 'expense' and t.total_cents is not null and t.day is not null and t.currency_norm = s.currency
"""

VIEWS = f"""
create view spend_monthly as
with counted as ({COUNTED})
select month, category, sum(total_cents) / 100.0 as amount, count(*) as receipts
from counted
group by month, category;

create view spend_by_merchant as
with counted as ({COUNTED}),
named as (
  select *, first_value(display) over (partition by merchant_key order by display is null, issued_at desc, id desc)
    as spelling
  from (select *, {display_spelling("merchant")} as display from counted)
)
select spelling as merchant, month, sum(total_cents) / 100.0 as amount, count(*) as receipts
from named
group by merchant_key, spelling, month;

-- each item and each receipt's remainder is one row before grouping, so a 3-item receipt never counts its total 3 times
create view spend_by_subcategory as
with counted as ({COUNTED}),
buckets as (
  select c.month, case when i.total_cents < 0 then 'discount' else i.sub_category_norm end as sub_category,
    i.total_cents as cents
  from counted c join items i on i.transaction_id = c.id
  where i.total_cents is not null
  union all
  select c.month, 'not itemised',
    c.total_cents - coalesce((select sum(i.total_cents) from items i where i.transaction_id = c.id), 0)
  from counted c
)
select month, sub_category, sum(cents) / 100.0 as amount
from buckets
group by month, sub_category
having sum(cents) <> 0;

-- priceChanges() does not require the parent receipt's total, only an expense, a date and the currency
create view price_history as
with purchases as (
  select i.id as item_id, i.transaction_id, i.product_key,
    coalesce({display_spelling("i.product_name")}, {display_spelling("i.name")}) as spelling,
    t.day, t.issued_at, {display_spelling("t.merchant")} as merchant, t.merchant_key,
    i.quantity, i.unit_price_cents, i.total_cents, i.pack_size, i.pack_unit,
    case when i.quantity > 0 then i.total_cents * 1.0 / i.quantity end as pack_ratio,
    case when i.pack_unit in ('g', 'ml', 'each') and i.quantity > 0 and i.pack_size > 0
      then i.total_cents * 1.0 / (i.quantity * i.pack_size) * (case i.pack_unit when 'each' then 1 else 1000 end)
    end as per_base_raw
  from items i join transactions t on t.id = i.transaction_id cross join snapshot s
  where t.type = 'expense' and t.day is not null and i.total_cents > 0 and i.product_key <> ''
    and t.currency_norm = s.currency
),
-- pricePerBaseUnit() returns null for a non-finite price, e.g. a pack size so small the division overflows
priced as (
  select *, case when abs(per_base_raw) <= {MAX_FINITE!r} then per_base_raw end as per_base_ratio from purchases
)
select product_key,
  first_value(spelling) over (partition by product_key order by spelling is null, issued_at desc, item_id desc)
    as product,
  day, merchant, merchant_key,
  (case when unit_price_cents > 0 then unit_price_cents else {js_round("pack_ratio")} end) / 100.0 as pack_price,
  case when per_base_ratio is not null then (case pack_unit when 'g' then 'kg' when 'ml' then 'L' else 'each' end)
  end as per_base,
  {js_round("per_base_ratio")} / 100.0 as per_base_price,
  quantity, total_cents / 100.0 as amount, item_id, transaction_id
from priced;

create view top_products as
select product_key, max(product) as product, count(*) as purchases, round(sum(amount), 2) as amount,
  min(day) as first_day, max(day) as last_day
from price_history
group by product_key;
"""
VIEW_NAMES = ("spend_monthly", "spend_by_merchant", "spend_by_subcategory", "price_history", "top_products")

TRANSACTION_COLUMNS = (
    "id", "day", "issued_at", "merchant", "name", "type", "total_cents", "currency", "category", "project"
)
ITEM_COLUMNS = (
    "id", "transaction_id", "name", "product_name", "sub_category", "quantity", "unit", "unit_price_cents",
    "total_cents", "pack_size", "pack_unit",
)
CODE_COLUMNS = ("code", "name")
TABLES = ("transactions", "items", "categories", "projects")


# productKey() of the app, except characters whose case mapping differs between Python's and Node's Unicode versions
def product_key(name: str | None) -> str:
    return collapse_whitespace(unicodedata.normalize("NFC", name or "")).lower()


# a blank stored product name falls back to the item name as written, not the app's normalizeProductName
def item_product_key(item: dict) -> str:
    return product_key(item.get("product_name")) or product_key(item.get("name"))


# the default and every receipt's currency get the same normalising, so the views compare plain equality
def normalize_currency(currency: object) -> str:
    return currency.strip(JS_WHITESPACE_CHARS).upper() if isinstance(currency, str) else ""


def insert_rows(db: sqlite3.Connection, table: str, columns: tuple[str, ...], rows: list[tuple]) -> None:
    marks = ", ".join("?" for _ in columns)
    db.executemany(f"insert into {table} ({', '.join(columns)}) values ({marks})", rows)


def write_snapshot(db: sqlite3.Connection, document: dict, host: str, taken_at: str) -> None:
    db.executescript(SCHEMA + VIEWS)
    insert_rows(
        db,
        "transactions",
        TRANSACTION_COLUMNS + ("merchant_key", "currency_norm"),
        [
            tuple(row.get(column) for column in TRANSACTION_COLUMNS)
            + (product_key(row.get("merchant")), normalize_currency(row.get("currency")))
            for row in document["transactions"]
        ],
    )
    insert_rows(
        db,
        "items",
        ITEM_COLUMNS + ("product_key", "sub_category_norm"),
        [
            tuple(row.get(column) for column in ITEM_COLUMNS)
            # spendBySubCategory reads a blank sub-category as other, so the column is never null
            + (item_product_key(row), normalize_sub_category(row.get("sub_category")) or "other")
            for row in document["items"]
        ],
    )
    for table in ("categories", "projects"):
        rows = [tuple(row.get(column) for column in CODE_COLUMNS) for row in document[table]]
        insert_rows(db, table, CODE_COLUMNS, rows)

    expected = document["counts"]
    inserted = {table: db.execute(f"select count(*) from {table}").fetchone()[0] for table in TABLES}
    wrong = [
        f"{table} {inserted[table]} of {expected.get(table)}"
        for table in TABLES
        if inserted[table] != expected.get(table)
    ]
    if wrong:
        raise SnapshotError(f"row counts differ from the box: {', '.join(wrong)}")
    orphans = db.execute(
        "select count(*) from items i where not exists (select 1 from transactions t where t.id = i.transaction_id)"
    ).fetchone()[0]
    if orphans:
        raise SnapshotError(f"{orphans} items reference a transaction missing from the export")
    db.execute(
        "insert into snapshot values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (SCHEMA_VERSION, taken_at, host, document["box_commit"], normalize_currency(document["default_currency"]))
        + tuple(inserted[table] for table in TABLES),
    )
    db.commit()


# the summary comes from the temp file before it is published, so a later read cannot misreport this run
def build(document: dict, out: Path, host: str, taken_at: str | None = None) -> dict:
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    taken_at = taken_at or datetime.now(timezone.utc).strftime(TAKEN_AT_FORMAT)
    # a unique name per run: a temp file left by a killed run neither blocks this one nor gets removed by it
    fd, temp_name = tempfile.mkstemp(prefix=f".{out.stem}-", suffix=".tmp", dir=out.parent)
    os.close(fd)
    temp = Path(temp_name)
    try:
        with closing(sqlite3.connect(temp)) as db:
            write_snapshot(db, document, host, taken_at)
            summary = summarize(db)
        try:
            os.replace(temp, out)
        except PermissionError:
            raise SnapshotError(f"cannot replace {out}: the file is open elsewhere, close it and retry") from None
    except BaseException:
        temp.unlink(missing_ok=True)
        raise
    return summary


def summarize(db: sqlite3.Connection) -> dict:
    rows = db.execute(
        "select schema_version, taken_at, host, box_commit, currency, transactions, items, categories, projects"
        " from snapshot"
    ).fetchall()
    if len(rows) != 1:
        raise SnapshotError(f"the snapshot table holds {len(rows)} rows, expected 1")
    first_day, last_day = db.execute("select min(day), max(day) from transactions").fetchone()
    views = {row[0] for row in db.execute("select name from sqlite_master where type = 'view'")}
    keys = ("schema_version", "taken_at", "host", "box_commit", "currency") + TABLES
    return dict(zip(keys, rows[0])) | {"first_day": first_day, "last_day": last_day, "views": views}


# read-only URI: checking a missing file must not create an empty database
def read_summary(path: Path) -> dict:
    with closing(sqlite3.connect(f"{Path(path).resolve().as_uri()}?mode=ro", uri=True)) as db:
        return summarize(db)


def fresh_summary(path: Path, host: str, max_age_minutes: float, now: datetime) -> dict | None:
    if not Path(path).is_file():
        return None
    try:
        summary = read_summary(path)
        taken_at = datetime.strptime(summary["taken_at"], TAKEN_AT_FORMAT).replace(tzinfo=timezone.utc)
    except (sqlite3.Error, SnapshotError, OSError, TypeError, ValueError):
        return None
    if summary["schema_version"] != SCHEMA_VERSION or not set(VIEW_NAMES) <= summary["views"]:
        return None
    # compared as numbers: timedelta(minutes=1e300) overflows; a snapshot from the future is stale, not fresh forever
    age_minutes = (now - taken_at).total_seconds() / 60
    if summary["host"] != host or not 0 <= age_minutes < max_age_minutes:
        return None
    return summary


def format_summary(path: Path, summary: dict, reused: bool) -> str:
    rows = ", ".join(f"{table} {summary[table]}" for table in TABLES)
    days = f"{summary['first_day']} to {summary['last_day']}" if summary["first_day"] else "none"
    return (
        f"{'reused' if reused else 'fetched'} {path}: host {summary['host']}, taken {summary['taken_at']}, "
        f"box commit {summary['box_commit']}, currency {summary['currency'] or '?'}; {rows}; days {days}"
    )


# failures the tool expects; anything else is a bug and keeps its traceback
EXPECTED_ERRORS = (SnapshotError, OSError, sqlite3.Error, KeyboardInterrupt)


def one_line(error: BaseException) -> str:
    message = " ".join(str(error).split())
    if isinstance(error, SnapshotError):
        return message
    return f"{type(error).__name__}: {message}" if message else type(error).__name__


def minutes(value: str) -> float:
    try:
        number = float(value)
    except ValueError:
        number = math.nan
    if not (math.isfinite(number) and number >= 0):
        raise argparse.ArgumentTypeError(f"expected a number of minutes, 0 or more, got {value!r}")
    return number


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="snapshot.py",
        description="Copy the box's transactions and items, read-only, into a local SQLite file with analysis views.",
    )
    parser.add_argument("--host", default=DEFAULT_HOST, help=f"ssh host of the box (default {DEFAULT_HOST})")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT, help=f"snapshot file (default {DEFAULT_OUT})")
    parser.add_argument(
        "--max-age-minutes",
        type=minutes,
        help="reuse the existing snapshot when it was taken from the same host less than this many minutes ago",
    )
    args = parser.parse_args(argv)
    # an expected failure is one line on stderr and exit 1: callers quote it, a traceback would bury it
    try:
        if args.max_age_minutes is not None:
            summary = fresh_summary(args.out, args.host, args.max_age_minutes, datetime.now(timezone.utc))
            if summary:
                print(format_summary(args.out, summary, reused=True))
                return 0
        summary = build(fetch(args.host), args.out, args.host)
        print(format_summary(args.out, summary, reused=False))
        return 0
    except EXPECTED_ERRORS as error:
        print(f"snapshot failed: {one_line(error)}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="backslashreplace")
    sys.exit(main())
