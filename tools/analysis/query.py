import argparse
import sqlite3
import sys
from contextlib import closing
from pathlib import Path

from snapshot import DEFAULT_OUT, EXPECTED_ERRORS, SnapshotError, one_line

DEFAULT_LIMIT = 50
MAX_LIMIT = 500
STATEMENT_STARTS = ("select", "with")


class QueryError(SnapshotError):
    pass


def check_statement(sql: str) -> str:
    # a guard against slips: the read-only open below is what keeps the snapshot unchanged
    words = sql.split(None, 1)
    if not words or words[0].lower() not in STATEMENT_STARTS:
        raise QueryError("only one statement starting with select or with is allowed")
    return sql


def cell(value: object) -> str:
    if value is None:
        return "NULL"
    # one row per line: tabs and line breaks inside receipt text would split it
    return str(value).replace("\\", "\\\\").replace("\t", "\\t").replace("\r", "\\r").replace("\n", "\\n")


def run(db_path: Path, sql: str, params: list[str], limit: int) -> tuple[list[str], list[tuple], bool]:
    db_path = Path(db_path)
    if not db_path.is_file():
        raise QueryError(f"no snapshot at {db_path}: run python tools/analysis/snapshot.py --max-age-minutes 60 first")
    with closing(sqlite3.connect(f"{db_path.resolve().as_uri()}?mode=ro", uri=True)) as db:
        cursor = db.execute(check_statement(sql), params)
        header = [column[0] for column in cursor.description or ()]
        rows = cursor.fetchmany(limit + 1)
    return header, rows[:limit], len(rows) > limit


def row_limit(value: str) -> int:
    try:
        number = int(value)
    except ValueError:
        number = 0
    if not 1 <= number <= MAX_LIMIT:
        raise argparse.ArgumentTypeError(f"expected a whole number from 1 to {MAX_LIMIT}, got {value!r}")
    return number


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="query.py",
        description="Run one read-only select over the analysis snapshot and print at most --limit rows, tab-separated.",
    )
    parser.add_argument("sql", help="one statement starting with select or with; ? marks a --param")
    parser.add_argument("--param", action="append", default=[], help="value for the next ?, in order (text)")
    parser.add_argument(
        "--limit", type=row_limit, default=DEFAULT_LIMIT, help=f"most rows to print (default {DEFAULT_LIMIT})"
    )
    parser.add_argument("--db", type=Path, default=DEFAULT_OUT, help=f"snapshot file (default {DEFAULT_OUT})")
    args = parser.parse_args(argv)
    try:
        header, rows, cut = run(args.db, args.sql, args.param, args.limit)
    except EXPECTED_ERRORS as error:
        print(f"query failed: {one_line(error)}", file=sys.stderr)
        return 1
    if header:
        print("\t".join(header))
    for row in rows:
        print("\t".join(cell(value) for value in row))
    if cut:
        print(f"more rows not shown: first {args.limit} printed, raise --limit or aggregate", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8", errors="backslashreplace")
    sys.stderr.reconfigure(encoding="utf-8", errors="backslashreplace")
    sys.exit(main())
