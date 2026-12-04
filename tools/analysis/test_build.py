import ast
import copy
import json
import os
import re
import shutil
import sqlite3
import subprocess
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest import mock

import snapshot
import subcategories

FIXTURE = Path(__file__).with_name("fixtures") / "export.json"
SUB_CATEGORIES_TS = Path(__file__).resolve().parents[2] / "lib" / "items" / "sub-categories.ts"
TAKEN_AT = "2026-12-05T01:02:03Z"
HOST = "box.test"


def fixture() -> dict:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def query(path: Path, sql: str, params: tuple = ()) -> list[tuple]:
    with closing(sqlite3.connect(path)) as db:
        return db.execute(sql, params).fetchall()


class BuildTestCase(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.out = Path(self.folder.name) / "analysis" / "taxhacker.sqlite"

    def build(self, document=None, taken_at=TAKEN_AT) -> Path:
        return snapshot.build(document or fixture(), self.out, HOST, taken_at)

    def files(self) -> list[str]:
        return sorted(path.name for path in self.out.parent.iterdir())


class BuildTests(BuildTestCase):
    def setUp(self):
        super().setUp()
        self.build()

    def columns(self, table: str) -> list[str]:
        return [row[1] for row in query(self.out, f"pragma table_info({table})")]

    def item(self, item_id_suffix: str, column: str):
        rows = query(self.out, f"select {column} from items where id like ?", (f"%{item_id_suffix}",))
        self.assertEqual(len(rows), 1)
        return rows[0][0]

    def test_creates_the_parent_folder_and_only_the_target_file(self):
        self.assertEqual(self.files(), ["taxhacker.sqlite"])

    def test_tables_and_columns(self):
        tables = {row[0] for row in query(self.out, "select name from sqlite_master where type = 'table'")}
        self.assertEqual(tables, {"transactions", "items", "categories", "projects", "snapshot"})
        self.assertEqual(
            self.columns("transactions"),
            ["id", "day", "issued_at", "merchant", "merchant_key", "name", "type", "total_cents", "currency",
             "currency_norm", "category", "project"],
        )
        self.assertEqual(
            self.columns("items"),
            ["id", "transaction_id", "name", "product_name", "product_key", "sub_category", "sub_category_norm",
             "quantity", "unit", "unit_price_cents", "total_cents", "pack_size", "pack_unit"],
        )
        self.assertEqual(self.columns("categories"), ["code", "name"])
        self.assertEqual(self.columns("projects"), ["code", "name"])
        self.assertEqual(
            self.columns("snapshot"),
            ["schema_version", "taken_at", "host", "box_commit", "currency", "transactions", "items", "categories",
             "projects"],
        )

    def test_row_counts_match_the_fixture(self):
        counts = fixture()["counts"]
        for table in snapshot.TABLES:
            self.assertEqual(query(self.out, f"select count(*) from {table}")[0][0], counts[table], table)

    def test_snapshot_row(self):
        self.assertEqual(
            query(self.out, "select * from snapshot"),
            [(snapshot.SCHEMA_VERSION, TAKEN_AT, HOST, "abc1234", "NZD", 9, 15, 3, 0)],
        )

    def test_build_returns_the_summary_of_what_it_published(self):
        summary = snapshot.build(fixture(), self.out, HOST, "2026-12-06T00:00:00Z")
        self.assertEqual(summary, snapshot.read_summary(self.out))
        self.assertEqual(summary["taken_at"], "2026-12-06T00:00:00Z")
        self.assertEqual(summary["views"], set(snapshot.VIEW_NAMES))

    def test_values_and_nulls_round_trip(self):
        self.assertEqual(
            query(self.out, "select day, issued_at, total_cents from transactions where id like '%07'"),
            [(None, None, 1200)],
        )
        self.assertEqual(self.item("07", "total_cents"), None)
        self.assertEqual(self.item("05", "unit"), None)
        self.assertEqual(self.item("05", "pack_size"), None)
        self.assertEqual(self.item("06", "product_name"), None)
        self.assertEqual(self.item("03", "quantity"), 1.25)
        self.assertEqual(self.item("06", "total_cents"), -300)
        self.assertEqual(
            query(self.out, "select merchant, currency from transactions where id like '%09'"),
            [("PAK'NSAVE  KĀPITI ", " nzd ")],
        )

    def test_non_ascii_text_is_unchanged(self):
        source = {row["id"]: row["merchant"] for row in fixture()["transactions"]}
        stored = dict(query(self.out, "select id, merchant from transactions"))
        self.assertEqual(stored, source)
        self.assertEqual(self.item("02", "product_name"), "Café Beans 500g")

    def test_merchant_key(self):
        keys = dict(query(self.out, "select id, merchant_key from transactions"))
        self.assertEqual(keys["00000000-0000-4000-8000-000000000001"], "fresh choice ōtaki")
        self.assertEqual(keys["00000000-0000-4000-8000-000000000003"], "pak'nsave kāpiti")
        self.assertEqual(keys["00000000-0000-4000-8000-000000000009"], "pak'nsave kāpiti")

    def test_product_key_merges_case_and_inner_whitespace(self):
        self.assertEqual(self.item("02", "product_key"), "café beans 500g")
        self.assertEqual(self.item("08", "product_key"), "café beans 500g")
        self.assertEqual(self.item("01", "product_key"), "anchor blue milk 2l")
        self.assertEqual(self.item("10", "product_key"), "anchor blue milk 2l")

    def test_blank_product_name_falls_back_to_the_item_name(self):
        self.assertEqual(self.item("09", "product_key"), "sparkling water 1.5l")
        self.assertEqual(self.item("06", "product_key"), "club card discount")

    def test_sub_category_norm(self):
        expected = {
            "01": "dairy & eggs",
            "02": "drinks",
            "03": "fresh produce",
            "04": "dairy & eggs",
            "05": "other",
            "06": "other",
            "07": "other",
            "09": "drinks",
            "11": "snacks & sweets",
            "14": "deli",
            "15": "meat & seafood",
        }
        for suffix, norm in expected.items():
            self.assertEqual(self.item(suffix, "sub_category_norm"), norm, suffix)
        self.assertEqual(self.item("03", "sub_category"), "Fresh  Produce")
        self.assertEqual(self.item("07", "sub_category"), None)


class KeyTests(unittest.TestCase):
    def test_product_key_is_nfc(self):
        decomposed = "Café Beans"
        self.assertEqual(snapshot.product_key(decomposed), "café beans")

    def test_product_key_collapses_js_whitespace(self):
        self.assertEqual(snapshot.product_key("  Flat\t\nWhite　﻿"), "flat white")

    def test_product_key_keeps_what_js_does_not_count_as_whitespace(self):
        self.assertEqual(snapshot.product_key("a\x1cb"), "a\x1cb")

    def test_product_key_of_nothing_is_empty(self):
        self.assertEqual(snapshot.product_key(None), "")
        self.assertEqual(snapshot.product_key("   "), "")

    def test_normalize_currency(self):
        self.assertEqual(snapshot.normalize_currency(" nzd "), "NZD")
        self.assertEqual(snapshot.normalize_currency(None), "")

    def test_normalize_currency_trims_the_js_trim_set(self):
        self.assertEqual(snapshot.normalize_currency("\N{ZERO WIDTH NO-BREAK SPACE}nzd\N{NO-BREAK SPACE}"), "NZD")
        self.assertEqual(
            snapshot.normalize_currency("nzd\N{INFORMATION SEPARATOR FOUR}"), "NZD\N{INFORMATION SEPARATOR FOUR}"
        )


class NormalizeSubCategoryTests(unittest.TestCase):
    def test_list_values_pass_through(self):
        for value in subcategories.SUB_CATEGORIES:
            self.assertEqual(subcategories.normalize_sub_category(value), value)

    def test_case_and_whitespace(self):
        self.assertEqual(subcategories.normalize_sub_category("  Dairy &  EGGS "), "dairy & eggs")

    def test_synonyms(self):
        self.assertEqual(subcategories.normalize_sub_category("Proteins"), "meat & seafood")
        self.assertEqual(subcategories.normalize_sub_category("canned  goods"), "pantry")
        self.assertEqual(subcategories.normalize_sub_category("others"), "other")

    def test_unknown_is_other(self):
        self.assertEqual(subcategories.normalize_sub_category("garden supplies"), "other")
        self.assertEqual(subcategories.normalize_sub_category("constructor"), "other")

    def test_blank_and_non_strings_are_none(self):
        for value in (None, "", "  \t", 3, ["dairy"]):
            self.assertIsNone(subcategories.normalize_sub_category(value), repr(value))


JS_TOKEN = re.compile(
    r"\s+|//[^\n]*|/\*.*?\*/"
    r"|(?P<string>\"(?:[^\"\\\n]|\\.)*\"|'(?:[^'\\\n]|\\.)*')|(?P<name>[A-Za-z_$][\w$]*)|(?P<punct>[,:])",
    re.DOTALL,
)


# every character of the block must be whitespace, a comment, a string, a bare key or punctuation
def js_tokens(source: str) -> list[tuple[str, object]]:
    tokens, position = [], 0
    while position < len(source):
        match = JS_TOKEN.match(source, position)
        if not match:
            raise ValueError(f"unparsed text at offset {position}: {source[position : position + 30]!r}")
        if match.lastgroup == "string":
            tokens.append(("string", ast.literal_eval(match.group())))
        elif match.lastgroup:
            tokens.append((match.lastgroup, match.group()))
        position = match.end()
    return tokens


def parse_string_list(source: str) -> tuple[str, ...]:
    values, expect_value = [], True
    for kind, text in js_tokens(source):
        if expect_value and kind == "string":
            values.append(text)
            expect_value = False
        elif not expect_value and (kind, text) == ("punct", ","):
            expect_value = True
        else:
            raise ValueError(f"unexpected {kind} {text!r} in a string list")
    return tuple(values)


def parse_string_record(source: str) -> dict[str, str]:
    tokens, record, position = js_tokens(source), {}, 0
    while position < len(tokens):
        entry = tokens[position : position + 3]
        if (
            len(entry) < 3
            or entry[0][0] not in ("string", "name")
            or entry[1] != ("punct", ":")
            or entry[2][0] != "string"
        ):
            raise ValueError(f"unexpected entry {entry!r} in a record")
        if entry[0][1] in record:
            raise ValueError(f"duplicate key {entry[0][1]!r}")
        record[entry[0][1]] = entry[2][1]
        position += 3
        if position < len(tokens):
            if tokens[position] != ("punct", ","):
                raise ValueError(f"expected a comma, found {tokens[position]!r}")
            position += 1
    return record


JS_SKIPPED = re.compile(r"//[^\n]*|/\*.*?\*/|\"(?:[^\"\\\n]|\\.)*\"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`", re.DOTALL)
CLOSERS = {"[": "]", "{": "}"}


# comments and strings blanked to spaces of the same length, so offsets still point into the source
def code_only(source: str) -> str:
    return JS_SKIPPED.sub(lambda match: " " * len(match.group()), source)


# the text between the bracket that ends `opener` (a regex) and its matching closer, both found outside comments
# and strings
def js_block(source: str, opener: str) -> str:
    code = code_only(source)
    found = list(re.finditer(opener, code))
    if len(found) != 1:
        raise ValueError(f"expected one {opener!r} outside comments and strings, found {len(found)}")
    start = found[0].end()
    bracket = code[start - 1]
    if bracket not in CLOSERS:
        raise ValueError(f"{opener!r} must end with an opening bracket")
    depth = 1
    for position in range(start, len(code)):
        if code[position] == bracket:
            depth += 1
        elif code[position] == CLOSERS[bracket]:
            depth -= 1
            if depth == 0:
                return source[start:position]
    raise ValueError(f"no closing {CLOSERS[bracket]!r} for {opener!r}")


SUB_CATEGORIES_OPENER = r"\bexport\s+const\s+SUB_CATEGORIES\s*=\s*\["
SYNONYMS_OPENER = r"\bconst\s+SYNONYMS\s*:\s*Record\s*<\s*string\s*,\s*SubCategory\s*>\s*=\s*\{"


class JsBlockTests(unittest.TestCase):
    def test_tolerates_whitespace_and_line_breaks(self):
        source = 'export  const\nSUB_CATEGORIES =\n  [ "a", "b" ]  as const'
        self.assertEqual(parse_string_list(js_block(source, SUB_CATEGORIES_OPENER)), ("a", "b"))
        source = "const SYNONYMS:Record< string,SubCategory >={ x: \"a\" }"
        self.assertEqual(parse_string_record(js_block(source, SYNONYMS_OPENER)), {"x": "a"})

    def test_openers_in_comments_and_strings_are_ignored(self):
        source = (
            '// export const SUB_CATEGORIES = ["old"]\n'
            '/* export const SUB_CATEGORIES = ["older"] */\n'
            'const note = "export const SUB_CATEGORIES = [\\"quoted\\"]"\n'
            'export const SUB_CATEGORIES = ["a"] as const'
        )
        self.assertEqual(parse_string_list(js_block(source, SUB_CATEGORIES_OPENER)), ("a",))

    def test_closers_in_comments_and_strings_do_not_end_the_block(self):
        source = 'export const SUB_CATEGORIES = [\n  "a]", // ] as const\n  /* ] */ "b",\n] as const'
        self.assertEqual(parse_string_list(js_block(source, SUB_CATEGORIES_OPENER)), ("a]", "b"))
        source = 'const SYNONYMS: Record<string, SubCategory> = {\n"x}": "a", // }\n}'
        self.assertEqual(parse_string_record(js_block(source, SYNONYMS_OPENER)), {"x}": "a"})

    def test_missing_duplicate_or_unclosed_blocks_fail(self):
        for source in (
            'const SUB_CATEGORIES = ["a"]',
            'export const SUB_CATEGORIES = ["a"]\nexport const SUB_CATEGORIES = ["b"]',
            'export const SUB_CATEGORIES = ["a", // ]',
        ):
            with self.assertRaises(ValueError, msg=source):
                js_block(source, SUB_CATEGORIES_OPENER)


class JsLiteralParserTests(unittest.TestCase):
    def test_comments_are_skipped(self):
        source = '"a", // "b",\n /* "c",\n "d", */ "e",'
        self.assertEqual(parse_string_list(source), ("a", "e"))

    def test_record_with_bare_and_quoted_keys(self):
        source = 'dairy: "dairy & eggs", // note\n "canned goods": \'pantry\' /* last */'
        self.assertEqual(parse_string_record(source), {"dairy": "dairy & eggs", "canned goods": "pantry"})

    def test_anything_else_fails(self):
        for source in ('"a" + "b"', '"a", ...rest', '"a", /* open', "`a`"):
            with self.assertRaises(ValueError, msg=source):
                parse_string_list(source)
        for source in ('a: "b" c: "d"', 'a: b', 'a: "b", a: "c"', '[a]: "b"'):
            with self.assertRaises(ValueError, msg=source):
                parse_string_record(source)


# inputs whose result depends on the rules, not the lists: JS \s, trim(), toLowerCase() and Object.hasOwn
RULE_SAMPLES = [
    ("  Dairy &  EGGS ", "dairy & eggs"),
    ("Proteins", "meat & seafood"),
    ("canned\tgoods", "pantry"),
    ("canned\n\n fish", "pantry"),
    ("\N{NO-BREAK SPACE}dairy\N{IDEOGRAPHIC SPACE}", "dairy & eggs"),
    ("\N{ZERO WIDTH NO-BREAK SPACE}Meat\N{EM SPACE}", "meat & seafood"),
    ("canned\N{LINE SEPARATOR}fish", "pantry"),
    ("cooking\N{NARROW NO-BREAK SPACE}oil", "pantry"),
    ("dairy\N{INFORMATION SEPARATOR FOUR}", "other"),
    ("dairy\N{ZERO WIDTH SPACE}", "other"),
    ("OTHERS", "other"),
    ("garden supplies", "other"),
    ("constructor", "other"),
    ("__proto__", "other"),
    ("toString", "other"),
    ("hasOwnProperty", "other"),
    ("", None),
    ("  \t", None),
    ("\N{NO-BREAK SPACE}\N{ZERO WIDTH NO-BREAK SPACE}", None),
    (None, None),
    (3, None),
    (True, None),
    (["dairy"], None),
    ({"dairy": "dairy"}, None),
]

NODE_NORMALIZE = """
import { readFileSync } from "node:fs"
const { normalizeSubCategory } = await import(process.env.SUB_CATEGORIES_URL)
const samples = JSON.parse(readFileSync(0, "utf8"))
process.stdout.write(JSON.stringify(samples.map((sample) => normalizeSubCategory(sample))))
"""


# None only when node is absent or cannot strip types; any other failure is a test failure, not a skip
def node_normalise(node: str | None, samples: list) -> list | None:
    if not node:
        return None
    probe = subprocess.run(
        [node, "-p", "process.features.typescript"], stdin=subprocess.DEVNULL, capture_output=True, timeout=60
    )
    if probe.returncode != 0:
        raise AssertionError(f"node probe failed with exit code {probe.returncode}: {probe.stderr[:200]!r}")
    support = probe.stdout.strip()
    if support in (b"false", b"undefined"):
        return None
    if support not in (b"strip", b"transform"):
        raise AssertionError(f"unexpected node probe output: {probe.stdout[:200]!r}")
    result = subprocess.run(
        [node, "--no-warnings", "--input-type=module", "-e", NODE_NORMALIZE],
        input=json.dumps(samples).encode("utf-8"),
        capture_output=True,
        timeout=60,
        env={**os.environ, "SUB_CATEGORIES_URL": SUB_CATEGORIES_TS.as_uri()},
    )
    if result.returncode != 0:
        stderr = result.stderr.decode("utf-8", errors="replace")[:300]
        raise AssertionError(f"node failed on {SUB_CATEGORIES_TS.name} with exit code {result.returncode}: {stderr}")
    try:
        results = json.loads(result.stdout.decode("utf-8"))
    except ValueError:
        results = None
    # a run that loaded the module but printed anything other than a list is a failure, never the skip
    if not isinstance(results, list):
        raise AssertionError(f"node printed no result list: {result.stdout[:200]!r}")
    return results


class SubCategoryParityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        source = SUB_CATEGORIES_TS.read_text(encoding="utf-8")
        cls.ts_sub_categories = parse_string_list(js_block(source, SUB_CATEGORIES_OPENER))
        cls.ts_synonyms = parse_string_record(js_block(source, SYNONYMS_OPENER))

    def samples(self) -> list[tuple[object, str | None]]:
        listed = [(value, value) for value in self.ts_sub_categories]
        synonyms = [(key, value) for key, value in self.ts_synonyms.items()]
        return listed + synonyms + RULE_SAMPLES

    def test_sub_categories_match(self):
        self.assertEqual(self.ts_sub_categories, subcategories.SUB_CATEGORIES)

    def test_synonyms_match(self):
        self.assertEqual(self.ts_synonyms, subcategories.SYNONYMS)

    def test_python_normaliser_gives_the_expected_results(self):
        for sample, expected in self.samples():
            self.assertEqual(subcategories.normalize_sub_category(sample), expected, repr(sample))

    # Node is optional: without it the table above is the contract the TS rules were checked against
    def test_node_normaliser_gives_the_same_results(self):
        samples = self.samples()
        results = node_normalise(shutil.which("node"), [sample for sample, _ in samples])
        if results is None:
            self.skipTest("node is not on PATH or cannot strip TypeScript types")
        self.assertEqual(results, [expected for _, expected in samples])


class NodeNormaliseTests(unittest.TestCase):
    def run_with(self, *results: subprocess.CompletedProcess):
        with mock.patch.object(subprocess, "run", side_effect=list(results)) as run:
            return node_normalise("node", ["dairy"]), run

    @staticmethod
    def done(code: int, stdout: bytes = b"", stderr: bytes = b"") -> subprocess.CompletedProcess:
        return subprocess.CompletedProcess([], code, stdout, stderr)

    def test_absent_node_skips(self):
        self.assertIsNone(node_normalise(None, ["dairy"]))

    def test_node_without_type_stripping_skips(self):
        for probe in (b"false\n", b"undefined\r\n"):
            with self.subTest(probe=probe):
                result, run = self.run_with(self.done(0, probe))
                self.assertIsNone(result)
                self.assertEqual(run.call_count, 1)

    def test_type_stripping_node_returns_the_results(self):
        for probe in (b"strip\n", b"transform\r\n"):
            with self.subTest(probe=probe):
                result, _ = self.run_with(self.done(0, probe), self.done(0, b'["dairy & eggs"]'))
                self.assertEqual(result, ["dairy & eggs"])

    def test_a_failing_load_fails_instead_of_skipping(self):
        with self.assertRaisesRegex(AssertionError, "exit code 1.*SyntaxError"):
            self.run_with(self.done(0, b"strip\n"), self.done(1, stderr=b"SyntaxError: bad"))

    def test_unexpected_probe_output_fails_instead_of_skipping(self):
        for probe in (b"", b"true\n", b"null\n", b"Strip\n"):
            with self.subTest(probe=probe):
                with self.assertRaisesRegex(AssertionError, "unexpected node probe output"):
                    self.run_with(self.done(0, probe))

    def test_a_successful_run_without_a_result_list_fails_instead_of_skipping(self):
        for stdout in (b"null", b"", b'{"0": "dairy & eggs"}', b"not json"):
            with self.subTest(stdout=stdout):
                with self.assertRaisesRegex(AssertionError, "no result list"):
                    self.run_with(self.done(0, b"strip\n"), self.done(0, stdout))

    def test_a_failing_probe_fails_instead_of_skipping(self):
        with self.assertRaisesRegex(AssertionError, "exit code 3"):
            self.run_with(self.done(3, stderr=b"broken"))


class BuildFailureTests(BuildTestCase):
    def test_count_mismatch_keeps_the_previous_file_and_leaves_no_temp_file(self):
        self.build(taken_at="2026-12-01T00:00:00Z")
        document = fixture()
        document["counts"]["items"] = 16
        with self.assertRaises(snapshot.SnapshotError) as raised:
            self.build(document)
        self.assertIn("items 15 of 16", str(raised.exception))
        self.assertEqual(self.files(), ["taxhacker.sqlite"])
        self.assertEqual(query(self.out, "select taken_at from snapshot"), [("2026-12-01T00:00:00Z",)])

    def test_missing_count_is_a_mismatch(self):
        document = fixture()
        del document["counts"]["projects"]
        with self.assertRaises(snapshot.SnapshotError):
            self.build(document)
        self.assertEqual(self.files(), [])

    def test_bad_row_leaves_no_temp_file(self):
        document = fixture()
        document["items"].append(copy.deepcopy(document["items"][0]))
        document["counts"]["items"] += 1
        with self.assertRaises(sqlite3.IntegrityError):
            self.build(document)
        self.assertEqual(self.files(), [])

    def test_stale_temp_file_from_a_killed_run_does_not_block_the_next_build(self):
        self.out.parent.mkdir(parents=True)
        stale = self.out.parent / ".taxhacker-killed.tmp"
        stale.write_bytes(b"half-written")
        self.build()
        self.assertEqual(self.files(), [".taxhacker-killed.tmp", "taxhacker.sqlite"])
        self.assertEqual(stale.read_bytes(), b"half-written")
        self.assertEqual(query(self.out, "select count(*) from items"), [(15,)])

    def test_open_target_says_so_and_keeps_the_previous_file(self):
        self.build(taken_at="2026-12-01T00:00:00Z")
        with mock.patch.object(snapshot.os, "replace", side_effect=PermissionError("in use")):
            with self.assertRaises(snapshot.SnapshotError) as raised:
                self.build()
        self.assertIn("open elsewhere", str(raised.exception))
        self.assertEqual(self.files(), ["taxhacker.sqlite"])
        self.assertEqual(query(self.out, "select taken_at from snapshot"), [("2026-12-01T00:00:00Z",)])

    def test_rebuild_replaces_the_previous_file(self):
        self.build(taken_at="2026-12-01T00:00:00Z")
        self.build(taken_at="2026-12-02T00:00:00Z")
        self.assertEqual(query(self.out, "select taken_at from snapshot"), [("2026-12-02T00:00:00Z",)])
        self.assertEqual(self.files(), ["taxhacker.sqlite"])

    def test_missing_id_or_code_keeps_the_previous_file(self):
        self.build(taken_at="2026-12-01T00:00:00Z")
        for table, column in (("transactions", "id"), ("items", "id"), ("items", "transaction_id"),
                              ("categories", "code")):
            with self.subTest(table=table, column=column):
                document = fixture()
                document[table][0][column] = None
                with self.assertRaises(sqlite3.IntegrityError):
                    self.build(document)
                self.assertEqual(self.files(), ["taxhacker.sqlite"])
                self.assertEqual(query(self.out, "select taken_at from snapshot"), [("2026-12-01T00:00:00Z",)])

    def test_missing_project_code_fails(self):
        document = fixture()
        document["projects"].append({"code": None, "name": "Nameless"})
        document["counts"]["projects"] = 1
        with self.assertRaises(sqlite3.IntegrityError):
            self.build(document)
        self.assertEqual(self.files(), [])

    def test_orphan_item_fails_like_a_count_mismatch(self):
        self.build(taken_at="2026-12-01T00:00:00Z")
        document = fixture()
        document["items"][0]["transaction_id"] = "00000000-0000-4000-8000-0000000000ff"
        with self.assertRaises(snapshot.SnapshotError) as raised:
            self.build(document)
        self.assertIn("1 items reference a transaction missing from the export", str(raised.exception))
        self.assertEqual(self.files(), ["taxhacker.sqlite"])
        self.assertEqual(query(self.out, "select taken_at from snapshot"), [("2026-12-01T00:00:00Z",)])


class CurrencyTrimTests(BuildTestCase):
    def spend(self) -> list[tuple]:
        return query(self.out, "select month, category, amount, receipts from spend_monthly order by 1, 2")

    def test_bom_and_nbsp_padded_currencies_are_counted(self):
        self.build()
        baseline = self.spend()
        document = fixture()
        document["default_currency"] = "\N{ZERO WIDTH NO-BREAK SPACE}nzd\N{NO-BREAK SPACE}"
        first = next(row for row in document["transactions"] if row["currency"] == "NZD")
        first["currency"] = "\N{EM SPACE}NZD\N{ZERO WIDTH NO-BREAK SPACE}"
        self.build(document)
        self.assertEqual(query(self.out, "select currency from snapshot"), [("NZD",)])
        self.assertEqual(self.spend(), baseline)

    def test_thin_space_and_bom_padding_on_the_default_and_a_receipt(self):
        self.build()
        baseline = self.spend()
        document = fixture()
        document["default_currency"] = "\N{THIN SPACE}nzd\N{ZERO WIDTH NO-BREAK SPACE}"
        first = next(row for row in document["transactions"] if row["currency"] == "NZD")
        first["currency"] = "\N{ZERO WIDTH NO-BREAK SPACE}nzd\N{THIN SPACE}"
        self.build(document)
        self.assertEqual(query(self.out, "select currency from snapshot"), [("NZD",)])
        self.assertEqual(
            query(self.out, "select currency, currency_norm from transactions where id = ?", (first["id"],)),
            [("\N{ZERO WIDTH NO-BREAK SPACE}nzd\N{THIN SPACE}", "NZD")],
        )
        self.assertEqual(self.spend(), baseline)

    def test_currency_norm_is_never_null(self):
        document = fixture()
        document["transactions"][0]["currency"] = None
        self.build(document)
        self.assertEqual(query(self.out, "select count(*) from transactions where currency_norm = ''"), [(1,)])

    def test_views_compare_the_stored_currency_not_sqlite_upper(self):
        # sqlite upper() folds ASCII only, JS toUpperCase() folds all of Unicode
        self.assertNotIn("upper(", snapshot.VIEWS.lower())


if __name__ == "__main__":
    unittest.main()
