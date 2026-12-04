import copy
import json
import re
import sqlite3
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
             "category", "project"],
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
            ["taken_at", "host", "box_commit", "currency", "transactions", "items", "categories", "projects"],
        )

    def test_row_counts_match_the_fixture(self):
        counts = fixture()["counts"]
        for table in snapshot.TABLES:
            self.assertEqual(query(self.out, f"select count(*) from {table}")[0][0], counts[table], table)

    def test_snapshot_row(self):
        self.assertEqual(
            query(self.out, "select * from snapshot"),
            [(TAKEN_AT, HOST, "abc1234", "NZD", 9, 15, 3, 0)],
        )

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

    def test_snapshot_currency(self):
        self.assertEqual(snapshot.snapshot_currency(" nzd "), "NZD")
        self.assertEqual(snapshot.snapshot_currency(None), "")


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


class SubCategoryParityTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.source = SUB_CATEGORIES_TS.read_text(encoding="utf-8")

    def block(self, opener: str, closer: str) -> str:
        start = self.source.index(opener) + len(opener)
        return self.source[start : self.source.index(closer, start)]

    def test_sub_categories_match(self):
        block = self.block("export const SUB_CATEGORIES = [", "] as const")
        self.assertEqual(tuple(re.findall(r'"([^"]*)"', block)), subcategories.SUB_CATEGORIES)

    def test_synonyms_match(self):
        block = self.block("const SYNONYMS: Record<string, SubCategory> = {", "\n}")
        entries = [line.strip() for line in block.split("\n") if line.strip()]
        synonyms = {}
        for entry in entries:
            match = re.fullmatch(r'(?:"([^"]+)"|(\w+)): "([^"]+)",?', entry)
            self.assertIsNotNone(match, f"unparsed SYNONYMS entry: {entry}")
            synonyms[match.group(1) or match.group(2)] = match.group(3)
        self.assertEqual(synonyms, subcategories.SYNONYMS)

    # the Python port copies these exact rules; a change here means changing normalize_sub_category too
    def test_normalize_sub_category_rules_unchanged(self):
        body = self.block("export function normalizeSubCategory(value: unknown): SubCategory | null {", "\n}")
        self.assertEqual(
            [line.strip() for line in body.split("\n") if line.strip()],
            [
                'if (typeof value !== "string") return null',
                'const key = value.replace(/\\s+/g, " ").trim().toLowerCase()',
                "if (!key) return null",
                "if (isSubCategory(key)) return key",
                'return Object.hasOwn(SYNONYMS, key) ? SYNONYMS[key] : "other"',
            ],
        )

    def test_is_sub_category_is_exact_membership(self):
        body = self.block("export function isSubCategory(value: unknown): value is SubCategory {", "\n}")
        self.assertEqual(body.strip(), "return SUB_CATEGORIES.some((subCategory) => subCategory === value)")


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


if __name__ == "__main__":
    unittest.main()
