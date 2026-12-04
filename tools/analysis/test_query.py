import hashlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

import query
import snapshot

FIXTURE = Path(__file__).with_name("fixtures") / "export.json"
SCRIPT = Path(__file__).with_name("query.py")


class QueryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = tempfile.TemporaryDirectory()
        cls.db = Path(cls.folder.name) / "taxhacker.sqlite"
        snapshot.build(json.loads(FIXTURE.read_text(encoding="utf-8")), cls.db, "box.test")

    @classmethod
    def tearDownClass(cls):
        cls.folder.cleanup()

    def run_query(self, *args: str) -> tuple[int, str, str]:
        stdout, stderr = io.StringIO(), io.StringIO()
        with redirect_stdout(stdout), redirect_stderr(stderr):
            code = query.main([*args, "--db", str(self.db)])
        return code, stdout.getvalue(), stderr.getvalue()

    def digest(self) -> str:
        return hashlib.sha256(self.db.read_bytes()).hexdigest()

    def test_aggregate_prints_header_and_rows(self):
        code, out, err = self.run_query("select type, count(*) as n from transactions group by type order by type")
        self.assertEqual((code, err), (0, ""))
        lines = out.splitlines()
        self.assertEqual(lines[0], "type\tn")
        self.assertIn("expense\t", out)

    def test_params_are_bound_in_order(self):
        code, out, _ = self.run_query(
            "select count(*) from transactions where type = ? and currency_norm = ?", "--param", "expense",
            "--param", "NZD",
        )
        self.assertEqual((code, out.splitlines()[1]), (0, "7"))
        _, swapped, _ = self.run_query(
            "select count(*) from transactions where type = ? and currency_norm = ?", "--param", "NZD",
            "--param", "expense",
        )
        self.assertEqual(swapped.splitlines()[1], "0")

    def test_param_text_is_never_sql(self):
        code, out, _ = self.run_query("select count(*) from transactions where type = ?", "--param", "x' or '1'='1")
        self.assertEqual((code, out.splitlines()[1]), (0, "0"))

    def test_limit_cuts_rows_and_says_so(self):
        code, out, err = self.run_query("select id from items order by id", "--limit", "2")
        self.assertEqual(code, 0)
        self.assertEqual(len(out.splitlines()), 3)
        self.assertIn("more rows not shown", err)

    def test_default_limit_is_50(self):
        code, out, err = self.run_query("with recursive n(i) as (select 1 union all select i + 1 from n) select i from n")
        self.assertEqual(code, 0)
        self.assertEqual(len(out.splitlines()), 51)
        self.assertIn("first 50", err)

    def test_limit_out_of_range_is_refused(self):
        for value in ("0", "501", "ten"):
            with self.assertRaises(SystemExit), redirect_stderr(io.StringIO()):
                query.main(["select 1", "--limit", value])

    def test_write_statement_refused(self):
        before = self.digest()
        for sql in ("delete from items", "update transactions set total_cents = 0", "drop view spend_monthly",
                    "attach database 'x.sqlite' as x", "pragma user_version = 3", ""):
            code, out, err = self.run_query(sql)
            self.assertEqual((code, out), (1, ""), sql)
            self.assertTrue(err.startswith("query failed: only one statement starting with select or with"), sql)
        self.assertEqual(self.digest(), before)

    def test_write_behind_with_refused_by_read_only_open(self):
        before = self.digest()
        code, out, err = self.run_query("with gone as (select 1) delete from items")
        self.assertEqual((code, out), (1, ""))
        self.assertIn("readonly", err)
        self.assertEqual(len(err.strip().splitlines()), 1)
        self.assertEqual(self.digest(), before)

    def test_multi_statement_refused(self):
        before = self.digest()
        code, out, err = self.run_query("select 1; delete from items")
        self.assertEqual((code, out), (1, ""))
        self.assertTrue(err.startswith("query failed: ProgrammingError"))
        self.assertEqual(self.digest(), before)

    def test_bad_sql_is_one_line(self):
        code, _, err = self.run_query("select nope from transactions")
        self.assertEqual(code, 1)
        self.assertEqual(err, "query failed: OperationalError: no such column: nope\n")

    def test_missing_snapshot_does_not_create_a_file(self):
        missing = Path(self.folder.name) / "missing.sqlite"
        stderr = io.StringIO()
        with redirect_stdout(io.StringIO()), redirect_stderr(stderr):
            code = query.main(["select 1", "--db", str(missing)])
        self.assertEqual(code, 1)
        self.assertIn("no snapshot at", stderr.getvalue())
        self.assertFalse(missing.exists())

    def test_cells_stay_on_one_line(self):
        code, out, _ = self.run_query("select ?, null", "--param", "a\tb\nc\\d")
        self.assertEqual(code, 0)
        self.assertEqual(out.splitlines()[1], "a\\tb\\nc\\\\d\tNULL")

    def test_script_prints_utf8(self):
        result = subprocess.run(
            [sys.executable, str(SCRIPT), "select ? as merchant", "--param", "Pak’nSave Māngere", "--db", str(self.db)],
            capture_output=True,
            # a cp1252 stdout would turn the macron into "?" without the script's own reconfigure
            env=os.environ | {"PYTHONIOENCODING": "cp1252", "PYTHONUTF8": "0"},
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.decode("utf-8").splitlines()[1], "Pak’nSave Māngere")


if __name__ == "__main__":
    unittest.main()
