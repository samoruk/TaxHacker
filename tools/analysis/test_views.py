import json
import math
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

import snapshot

FIXTURE = Path(__file__).with_name("fixtures") / "export.json"


def fixture() -> dict:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def by_suffix(rows: list[dict], suffix: str) -> dict:
    return next(row for row in rows if row["id"].endswith(suffix))


class ViewTestCase(unittest.TestCase):
    document: dict | None = None

    @classmethod
    def setUpClass(cls):
        cls.folder = tempfile.TemporaryDirectory()
        cls.out = Path(cls.folder.name) / "taxhacker.sqlite"
        snapshot.build(cls.document or fixture(), cls.out, "box.test")
        cls.db = sqlite3.connect(cls.out)

    @classmethod
    def tearDownClass(cls):
        cls.db.close()
        cls.folder.cleanup()

    def rows(self, sql: str, params: tuple = ()) -> list[tuple]:
        return self.db.execute(sql, params).fetchall()


class ViewSetTests(ViewTestCase):
    def test_the_five_views_exist(self):
        views = {row[0] for row in self.rows("select name from sqlite_master where type = 'view'")}
        self.assertEqual(views, set(snapshot.VIEW_NAMES))

    def test_views_do_not_use_sqlite_lower(self):
        self.assertNotIn("lower(", snapshot.VIEWS.lower())

    def test_view_columns(self):
        expected = {
            "spend_monthly": ["month", "category", "amount", "receipts"],
            "spend_by_merchant": ["merchant", "month", "amount", "receipts"],
            "spend_by_subcategory": ["month", "sub_category", "amount"],
            "price_history": [
                "product_key", "product", "day", "merchant", "merchant_key", "pack_price", "per_base", "per_base_price",
                "quantity", "amount", "item_id", "transaction_id",
            ],
            "top_products": ["product_key", "product", "purchases", "amount", "first_day", "last_day"],
        }
        for view, columns in expected.items():
            self.assertEqual([row[1] for row in self.rows(f"pragma table_info({view})")], columns, view)


class SpendMonthlyTests(ViewTestCase):
    def test_counted_expenses_per_month_and_category(self):
        self.assertEqual(
            self.rows("select * from spend_monthly order by month, category"),
            [("2026-10", "groceries", 65.5, 2), ("2026-11", "fuel", 80.0, 1), ("2026-11", "groceries", 62.9, 3)],
        )

    def test_income_undated_and_other_currency_are_excluded(self):
        total = self.rows("select sum(amount), sum(receipts) from spend_monthly")[0]
        # 150000 income, 1200 undated and 2599 USD would each change these
        self.assertEqual(total, (208.4, 6))
        self.assertEqual(self.rows("select count(*) from spend_monthly where category = 'income'"), [(0,)])

    def test_currency_is_compared_trimmed_and_uppercased(self):
        # the " nzd " receipt of 33.00 is counted in November
        self.assertEqual(
            self.rows("select receipts from spend_monthly where month = '2026-11' and category = 'groceries'"), [(3,)]
        )

    def test_month_is_the_auckland_day(self):
        # issued 2026-10-31T11:30Z is 2026-11-01 in Auckland
        self.assertEqual(
            self.rows(
                "select amount from spend_by_merchant where merchant = 'Fresh Choice Ōtaki' and month = '2026-11'"
            ),
            [(19.9,)],
        )


class SpendByMerchantTests(ViewTestCase):
    def test_rows(self):
        self.assertEqual(
            self.rows("select * from spend_by_merchant order by merchant, month"),
            [
                ("Fresh Choice Ōtaki", "2026-10", 65.5, 2),
                ("Fresh Choice Ōtaki", "2026-11", 19.9, 1),
                ("PAK'NSAVE  KĀPITI", "2026-11", 43.0, 2),
                ("Z Energy", "2026-11", 80.0, 1),
            ],
        )

    def test_most_recent_spelling_names_the_key_in_every_month(self):
        spellings = {row[0] for row in self.rows("select merchant from spend_by_merchant where merchant like 'Fresh%'")}
        self.assertEqual(spellings, {"Fresh Choice Ōtaki"})

    def test_excluded_receipts_do_not_name_merchants(self):
        merchants = {row[0] for row in self.rows("select merchant from spend_by_merchant")}
        self.assertFalse(merchants & {"Amazon", "Acme Payroll", "Corner Dairy"})


class SpendByMerchantTieTests(ViewTestCase):
    document = fixture()
    # two receipts of one store at the same instant: the higher id wins
    by_suffix(document["transactions"], "02").update(issued_at="2026-10-31T11:30:00.000Z", day="2026-11-01")
    by_suffix(document["transactions"], "02")["merchant"] = "FRESH CHOICE ŌTAKI (tie)"
    by_suffix(document["transactions"], "08")["merchant"] = "fresh choice ōtaki (tie)"

    def test_ties_are_broken_by_id(self):
        self.assertEqual(
            self.rows("select distinct merchant from spend_by_merchant where merchant like '%(tie)'"),
            [("fresh choice ōtaki (tie)",)],
        )


class SpendBySubCategoryTests(ViewTestCase):
    def buckets(self, month: str) -> dict:
        return dict(self.rows("select sub_category, amount from spend_by_subcategory where month = ?", (month,)))

    def test_october(self):
        self.assertEqual(
            self.buckets("2026-10"),
            {
                "dairy & eggs": 13.94,
                "drinks": 14.5,
                "fresh produce": 4.36,
                "other": 6.5,
                "discount": -3.0,
                "not itemised": 29.2,
            },
        )

    def test_november(self):
        self.assertEqual(
            self.buckets("2026-11"),
            {
                "dairy & eggs": 10.5,
                "snacks & sweets": 1.5,
                "bakery": 3.0,
                "drinks": 19.9,
                "meat & seafood": 13.2,
                "not itemised": 94.8,
            },
        )

    def test_null_total_item_is_skipped(self):
        # the null-total paper bag (sub-category other) leaves October's other at the twine's 6.50
        self.assertEqual(self.buckets("2026-10")["other"], 6.5)

    def test_over_itemised_receipt_has_a_negative_remainder(self):
        receipt = "00000000-0000-4000-8000-000000000003"
        self.assertEqual(
            self.rows(
                "select t.total_cents - sum(i.total_cents) from transactions t join items i on i.transaction_id = t.id "
                "where t.id = ?",
                (receipt,),
            ),
            [(-500,)],
        )
        # 80.00 unitemised fuel + 19.80 chicken remainder - 5.00 over-itemised
        self.assertEqual(self.buckets("2026-11")["not itemised"], 94.8)

    def test_excluded_receipts_add_no_buckets(self):
        self.assertEqual(
            self.rows("select distinct month from spend_by_subcategory order by month"), [("2026-10",), ("2026-11",)]
        )
        self.assertNotIn("household", self.buckets("2026-11"))
        self.assertNotIn("deli", self.buckets("2026-11"))

    def test_sums_to_spend_monthly_per_month(self):
        monthly = dict(self.rows("select month, round(sum(amount), 2) from spend_monthly group by month"))
        by_sub = dict(self.rows("select month, round(sum(amount), 2) from spend_by_subcategory group by month"))
        self.assertEqual(by_sub, monthly)
        self.assertEqual(monthly, {"2026-10": 65.5, "2026-11": 142.9})


class ZeroBucketTests(ViewTestCase):
    document = fixture()
    # a fully itemised receipt alone in its month, and a zero-total item alone in its bucket
    by_suffix(document["transactions"], "08").update(issued_at="2026-12-01T01:00:00.000Z", day="2026-12-01")
    document["items"].append(
        dict(
            by_suffix(document["items"], "11"),
            id="10000000-0000-4000-8000-000000000099",
            transaction_id="00000000-0000-4000-8000-000000000004",
            sub_category="household",
            total_cents=0,
            unit_price_cents=0,
        )
    )
    document["counts"]["items"] += 1

    def test_zero_buckets_are_dropped(self):
        self.assertEqual(
            self.rows("select sub_category, amount from spend_by_subcategory where month = '2026-12'"),
            [("drinks", 19.9)],
        )
        self.assertEqual(
            self.rows("select count(*) from spend_by_subcategory where sub_category = 'household' or amount = 0"),
            [(0,)],
        )

    def test_invariant_still_holds(self):
        monthly = dict(self.rows("select month, round(sum(amount), 2) from spend_monthly group by month"))
        by_sub = dict(self.rows("select month, round(sum(amount), 2) from spend_by_subcategory group by month"))
        self.assertEqual(by_sub, monthly)

    def test_zero_total_item_is_not_a_purchase(self):
        self.assertEqual(self.rows("select count(*) from price_history where item_id like '%99'"), [(0,)])


class PriceHistoryTests(ViewTestCase):
    def item(self, suffix: str) -> dict:
        cursor = self.db.execute("select * from price_history where item_id like ?", (f"%{suffix}",))
        rows = cursor.fetchall()
        self.assertEqual(len(rows), 1, suffix)
        return dict(zip([column[0] for column in cursor.description], rows[0]))

    def test_rows_are_positive_items_of_counted_style_receipts(self):
        ids = sorted(row[0][-2:] for row in self.rows("select item_id from price_history"))
        # 06 discount, 07 null total, 13 USD, 14 undated are out
        self.assertEqual(ids, ["01", "02", "03", "04", "05", "08", "09", "10", "11", "12", "15"])

    def test_pack_price_prefers_a_positive_stored_unit_price(self):
        self.assertEqual(self.item("03")["pack_price"], 3.49)
        self.assertEqual(self.item("12")["pack_price"], 3.0)

    def test_pack_price_falls_back_to_total_over_quantity(self):
        # unit price 0 is not positive: 400 / 2
        self.assertEqual(self.item("09")["pack_price"], 2.0)
        # no unit price: 1050 / 2 rounded to 525 cents
        self.assertEqual(self.item("10")["pack_price"], 5.25)
        self.assertEqual(self.item("04")["pack_price"], 8.99)

    def test_per_kg_from_grams(self):
        self.assertEqual((self.item("02")["per_base"], self.item("02")["per_base_price"]), ("kg", 29.0))
        # 436 / 1250 g is 348.8 cents per kg, rounded before the cents become dollars
        self.assertEqual((self.item("03")["per_base"], self.item("03")["per_base_price"]), ("kg", 3.49))
        self.assertEqual(self.item("15")["per_base_price"], 16.5)

    def test_per_litre_from_millilitres(self):
        self.assertEqual((self.item("01")["per_base"], self.item("01")["per_base_price"]), ("L", 2.48))
        # 262.5 cents rounds half up as Math.round does
        self.assertEqual(self.item("10")["per_base_price"], 2.63)
        self.assertEqual(self.item("09")["per_base_price"], 1.33)

    def test_per_each(self):
        self.assertEqual((self.item("04")["per_base"], self.item("04")["per_base_price"]), ("each", 0.75))

    def test_zero_quantity_or_pack_size_has_no_base_price(self):
        for suffix in ("11", "12"):
            self.assertEqual((self.item(suffix)["per_base"], self.item(suffix)["per_base_price"]), (None, None))

    def test_missing_pack_has_no_base_price(self):
        self.assertEqual((self.item("05")["per_base"], self.item("05")["per_base_price"]), (None, None))

    def test_blank_product_name_falls_back_to_the_item_name(self):
        row = self.item("09")
        self.assertEqual((row["product_key"], row["product"]), ("sparkling water 1.5l", "Sparkling Water 1.5L"))

    def test_product_is_the_most_recent_spelling(self):
        self.assertEqual(self.item("01")["product"], "anchor blue  milk 2L")
        self.assertEqual(self.item("02")["product"], "Café  beans   500G")

    def test_merchant_is_the_receipt_spelling_trimmed(self):
        self.assertEqual(self.item("15")["merchant"], "PAK'NSAVE  KĀPITI")
        self.assertEqual(self.item("01")["merchant"], "FRESH CHOICE ŌTAKI")

    def test_merchant_key_groups_the_spellings_of_one_store(self):
        self.assertEqual(self.item("15")["merchant_key"], "pak'nsave kāpiti")
        self.assertEqual(self.item("01")["merchant_key"], "fresh choice ōtaki")
        self.assertEqual(
            self.rows(
                "select count(*) from price_history p join transactions t on t.id = p.transaction_id"
                " where p.merchant_key is not t.merchant_key"
            ),
            [(0,)],
        )

    def test_amount_and_day(self):
        row = self.item("10")
        self.assertEqual((row["day"], row["amount"], row["quantity"]), ("2026-11-02", 10.5, 2.0))


class PriceHistoryEdgeTests(ViewTestCase):
    document = fixture()
    # bread without a stored unit price and with quantity 0 has no pack price
    by_suffix(document["items"], "12")["unit_price_cents"] = None
    # an unknown pack unit gives no base price
    by_suffix(document["items"], "15")["pack_unit"] = "kg"
    # the parent total is not required, as in priceChanges
    by_suffix(document["transactions"], "03")["total_cents"] = None

    def test_zero_quantity_without_unit_price_has_no_pack_price(self):
        self.assertEqual(self.rows("select pack_price from price_history where item_id like '%12'"), [(None,)])

    def test_unknown_pack_unit_has_no_base_price(self):
        self.assertEqual(
            self.rows("select per_base, per_base_price from price_history where item_id like '%15'"), [(None, None)]
        )

    def test_receipt_without_total_still_has_prices(self):
        self.assertEqual(self.rows("select count(*) from price_history where transaction_id like '%03'"), [(3,)])
        self.assertEqual(
            self.rows("select receipts from spend_monthly where month = '2026-11' and category = 'groceries'"), [(2,)]
        )


class BlankSpellingTests(ViewTestCase):
    document = fixture()
    # the most recent milk purchase has a product name of JS-only whitespace: the item name must win
    by_suffix(document["items"], "10")["product_name"] = (
        "\N{ZERO WIDTH NO-BREAK SPACE}\N{IDEOGRAPHIC SPACE}\N{THIN SPACE}"
    )
    by_suffix(document["transactions"], "04")["merchant"] = "\N{THIN SPACE}\N{ZERO WIDTH NO-BREAK SPACE}"

    def test_whitespace_only_product_name_never_wins_over_the_item_name(self):
        self.assertEqual(
            self.rows(
                "select distinct product_key, product from price_history where item_id like '%10' or item_id like '%01'"
            ),
            [("anchor blue milk 2l", "Anchor blue milk 2l")],
        )

    def test_whitespace_only_merchant_is_null_not_blank(self):
        self.assertEqual(
            self.rows("select merchant, amount from spend_by_merchant where month = '2026-11' and amount = 80"),
            [(None, 80.0)],
        )
        self.assertEqual(self.rows("select count(*) from spend_by_merchant where trim(merchant) = ''"), [(0,)])


class PriceRoundingTests(ViewTestCase):
    document = fixture()
    template = by_suffix(document["items"], "04")
    document["items"] += [
        # 3 / 6.000000000000001 is 0.49999999999999994: Math.round gives 0, sqlite round() gives 1
        dict(template, id="10000000-0000-4000-8000-000000000097", transaction_id="00000000-0000-4000-8000-000000000003",
             unit_price_cents=None, total_cents=3, quantity=6.000000000000001, pack_size=1, pack_unit="each"),
        # 105 / 2 is an exact half cent
        dict(template, id="10000000-0000-4000-8000-000000000098", transaction_id="00000000-0000-4000-8000-000000000003",
             unit_price_cents=None, total_cents=105, quantity=2, pack_size=1, pack_unit="each"),
        # 100 / 1e-20 is 1e22, past where cast() saturates
        dict(template, id="10000000-0000-4000-8000-000000000095", transaction_id="00000000-0000-4000-8000-000000000003",
             unit_price_cents=None, total_cents=100, quantity=1, pack_size=1e-20, pack_unit="each"),
        # 100 / 1e-320 overflows to infinity
        dict(template, id="10000000-0000-4000-8000-000000000096", transaction_id="00000000-0000-4000-8000-000000000003",
             unit_price_cents=None, total_cents=100, quantity=1, pack_size=1e-320, pack_unit="each"),
    ]
    document["counts"]["items"] += 4

    def test_js_round_expression(self):
        cases = {
            0.49999999999999994: 0, 0.5: 1, 262.5: 263, 2.4999999999999996: 2, 0: 0, 7.0: 7, None: None,
            4503599627370495.5: 4503599627370496, 1e22: 1e22, 2.0**63: 2.0**63, math.inf: math.inf,
        }
        for value, expected in cases.items():
            rows = self.rows(f"select {snapshot.js_round('x')} from (select ? as x)", (value,))
            self.assertEqual(rows, [(expected,)], value)

    def test_just_below_half_rounds_down(self):
        self.assertEqual(
            self.rows("select pack_price, per_base, per_base_price from price_history where item_id like '%97'"),
            [(0.0, "each", 0.0)],
        )

    def test_integral_value_past_2_pow_52_passes_through(self):
        self.assertEqual(
            self.rows("select pack_price, per_base, per_base_price from price_history where item_id like '%95'"),
            [(1.0, "each", 1e20)],
        )

    def test_non_finite_per_base_price_is_null(self):
        self.assertEqual(
            self.rows("select pack_price, per_base, per_base_price from price_history where item_id like '%96'"),
            [(1.0, None, None)],
        )

    def test_view_math_change_bumped_the_schema_version(self):
        self.assertGreaterEqual(snapshot.SCHEMA_VERSION, 3)

    def test_exact_half_cent_rounds_up(self):
        self.assertEqual(
            self.rows("select pack_price, per_base_price from price_history where item_id like '%98'"), [(0.53, 0.53)]
        )


class TopProductsTests(ViewTestCase):
    def test_rows(self):
        self.assertEqual(
            self.rows("select * from top_products where purchases > 1 order by product_key"),
            [
                ("anchor blue milk 2l", "anchor blue  milk 2L", 2, 15.45, "2026-10-03", "2026-11-02"),
                ("café beans 500g", "Café  beans   500G", 2, 30.4, "2026-10-03", "2026-11-01"),
            ],
        )

    def test_covers_every_price_history_row(self):
        self.assertEqual(self.rows("select count(*) from top_products"), [(9,)])
        self.assertEqual(
            self.rows("select sum(purchases), round(sum(amount), 2) from top_products"),
            self.rows("select count(*), round(sum(amount), 2) from price_history"),
        )


if __name__ == "__main__":
    unittest.main()
