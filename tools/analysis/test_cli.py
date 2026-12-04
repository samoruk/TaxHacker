import io
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing, redirect_stderr, redirect_stdout
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest import mock

import snapshot

FIXTURE = Path(__file__).with_name("fixtures") / "export.json"
REPO_ROOT = Path(__file__).resolve().parents[2]
HOST = "box.test"


def fixture() -> dict:
    return json.loads(FIXTURE.read_text(encoding="utf-8"))


def ago(minutes: float) -> str:
    return (datetime.now(timezone.utc) - timedelta(minutes=minutes)).strftime(snapshot.TAKEN_AT_FORMAT)


def taken_at(path: Path) -> str:
    with closing(sqlite3.connect(path)) as db:
        return db.execute("select taken_at from snapshot").fetchone()[0]


class CliTestCase(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.out = Path(self.folder.name) / "taxhacker.sqlite"
        self.fetch = mock.Mock(side_effect=lambda host: fixture())
        patcher = mock.patch.object(snapshot, "fetch", self.fetch)
        patcher.start()
        self.addCleanup(patcher.stop)

    def run_cli(self, *args: str) -> tuple[int, str, str]:
        stdout, stderr = io.StringIO(), io.StringIO()
        with redirect_stdout(stdout), redirect_stderr(stderr):
            code = snapshot.main(["--host", HOST, "--out", str(self.out), *args])
        return code, stdout.getvalue(), stderr.getvalue()

    def previous(self, minutes_ago: float = 5, host: str = HOST) -> str:
        stamp = ago(minutes_ago)
        snapshot.build(fixture(), self.out, host, stamp)
        return stamp

    def files(self) -> list[str]:
        return sorted(path.name for path in self.out.parent.iterdir())


class SummaryTests(CliTestCase):
    def test_fetches_builds_and_prints_one_summary_line(self):
        code, stdout, stderr = self.run_cli()
        self.assertEqual((code, stderr), (0, ""))
        self.fetch.assert_called_once_with(HOST)
        lines = stdout.splitlines()
        self.assertEqual(len(lines), 1)
        line = lines[0]
        self.assertTrue(line.startswith(f"fetched {self.out}: host {HOST}, taken "), line)
        self.assertIn(f"taken {taken_at(self.out)}", line)
        self.assertIn("box commit abc1234, currency NZD", line)
        self.assertIn("transactions 9, items 15, categories 3, projects 0", line)
        self.assertTrue(line.endswith("days 2026-10-03 to 2026-11-28"), line)

    def test_defaults(self):
        default_out = Path(self.folder.name) / "default" / "taxhacker.sqlite"
        stdout = io.StringIO()
        with mock.patch.object(snapshot, "DEFAULT_OUT", default_out), redirect_stdout(stdout):
            self.assertEqual(snapshot.main([]), 0)
        self.fetch.assert_called_once_with(snapshot.DEFAULT_HOST)
        self.assertTrue(default_out.is_file())
        self.assertEqual(snapshot.DEFAULT_HOST, "192.168.42.190")
        self.assertEqual(str(snapshot.DEFAULT_OUT), r"D:\backups\taxhacker\analysis\taxhacker.sqlite")

    def test_summary_comes_from_the_built_file_not_a_later_read(self):
        with mock.patch.object(snapshot, "read_summary", side_effect=AssertionError("read after publish")):
            code, stdout, stderr = self.run_cli()
        self.assertEqual((code, stderr), (0, ""))
        self.assertIn(f"taken {taken_at(self.out)}", stdout)
        self.assertIn("transactions 9, items 15, categories 3, projects 0", stdout)

    def test_failed_publish_prints_no_summary(self):
        with mock.patch.object(snapshot.os, "replace", side_effect=PermissionError(13, "denied")):
            code, stdout, stderr = self.run_cli()
        self.assertEqual((code, stdout), (1, ""))
        self.assertIn("is open elsewhere", stderr)
        self.assertEqual(self.files(), [])

    def test_summary_without_dated_rows(self):
        document = fixture()
        for row in document["transactions"]:
            row["day"] = None
        self.fetch.side_effect = lambda host: document
        code, stdout, _ = self.run_cli()
        self.assertEqual(code, 0)
        self.assertTrue(stdout.rstrip("\n").endswith("days none"), stdout)


class FreshnessTests(CliTestCase):
    def test_fresh_same_host_file_skips_the_fetch(self):
        stamp = self.previous(minutes_ago=5)
        code, stdout, stderr = self.run_cli("--max-age-minutes", "60")
        self.assertEqual((code, stderr), (0, ""))
        self.fetch.assert_not_called()
        self.assertTrue(stdout.startswith(f"reused {self.out}: host {HOST}, taken {stamp}"), stdout)
        self.assertIn("transactions 9, items 15, categories 3, projects 0", stdout)
        self.assertEqual(taken_at(self.out), stamp)

    def test_stale_file_fetches(self):
        stamp = self.previous(minutes_ago=61)
        code, stdout, _ = self.run_cli("--max-age-minutes", "60")
        self.assertEqual(code, 0)
        self.fetch.assert_called_once_with(HOST)
        self.assertTrue(stdout.startswith("fetched "), stdout)
        self.assertNotEqual(taken_at(self.out), stamp)

    def test_other_host_fetches(self):
        self.previous(minutes_ago=5, host="other.test")
        code, _, _ = self.run_cli("--max-age-minutes", "60")
        self.assertEqual(code, 0)
        self.fetch.assert_called_once_with(HOST)
        with closing(sqlite3.connect(self.out)) as db:
            self.assertEqual(db.execute("select host from snapshot").fetchone(), (HOST,))

    def test_future_snapshot_fetches(self):
        self.previous(minutes_ago=-30)
        self.assertEqual(self.run_cli("--max-age-minutes", "60")[0], 0)
        self.fetch.assert_called_once_with(HOST)

    def test_unreadable_file_fetches_and_is_replaced(self):
        self.out.write_bytes(b"not a database")
        code, _, _ = self.run_cli("--max-age-minutes", "60")
        self.assertEqual(code, 0)
        self.fetch.assert_called_once_with(HOST)
        self.assertEqual(self.files(), ["taxhacker.sqlite"])
        with closing(sqlite3.connect(self.out)) as db:
            self.assertEqual(db.execute("select count(*) from items").fetchone(), (15,))

    def test_file_without_a_snapshot_row_fetches(self):
        with closing(sqlite3.connect(self.out)) as db:
            db.execute("create table snapshot (taken_at text)")
        self.assertEqual(self.run_cli("--max-age-minutes", "60")[0], 0)
        self.fetch.assert_called_once_with(HOST)

    def test_missing_file_fetches_and_the_check_creates_nothing(self):
        self.fetch.side_effect = snapshot.SnapshotError("ssh to box.test failed with exit code 255")
        code, _, _ = self.run_cli("--max-age-minutes", "60")
        self.assertEqual(code, 1)
        self.fetch.assert_called_once_with(HOST)
        self.assertEqual(self.files(), [])

    def test_without_max_age_a_fresh_file_is_fetched_again(self):
        self.previous(minutes_ago=1)
        self.assertEqual(self.run_cli()[0], 0)
        self.fetch.assert_called_once_with(HOST)

    def test_zero_max_age_always_fetches(self):
        self.previous(minutes_ago=0)
        self.assertEqual(self.run_cli("--max-age-minutes", "0")[0], 0)
        self.fetch.assert_called_once_with(HOST)

    def test_huge_max_age_reuses_without_overflow(self):
        stamp = self.previous(minutes_ago=5)
        for value in ("1e300", "1.7976931348623157e308"):
            with self.subTest(value=value):
                code, stdout, stderr = self.run_cli("--max-age-minutes", value)
                self.assertEqual((code, stderr), (0, ""))
                self.assertTrue(stdout.startswith(f"reused {self.out}: host {HOST}, taken {stamp}"), stdout)
        self.fetch.assert_not_called()

    def test_huge_max_age_still_refuses_a_future_snapshot(self):
        self.previous(minutes_ago=-30)
        self.assertEqual(self.run_cli("--max-age-minutes", "1e300")[0], 0)
        self.fetch.assert_called_once_with(HOST)

    def test_other_schema_version_fetches(self):
        self.previous(minutes_ago=5)
        with closing(sqlite3.connect(self.out)) as db:
            db.execute("update snapshot set schema_version = schema_version - 1")
            db.commit()
        code, stdout, _ = self.run_cli("--max-age-minutes", "60")
        self.assertEqual(code, 0)
        self.fetch.assert_called_once_with(HOST)
        self.assertTrue(stdout.startswith("fetched "), stdout)

    def test_file_without_a_schema_version_fetches(self):
        self.previous(minutes_ago=5)
        with closing(sqlite3.connect(self.out)) as db:
            db.execute("alter table snapshot drop column schema_version")
            db.commit()
        self.assertEqual(self.run_cli("--max-age-minutes", "60")[0], 0)
        self.fetch.assert_called_once_with(HOST)

    def test_missing_view_fetches(self):
        for view in snapshot.VIEW_NAMES:
            with self.subTest(view=view):
                self.fetch.reset_mock()
                self.previous(minutes_ago=5)
                with closing(sqlite3.connect(self.out)) as db:
                    db.execute(f"drop view {view}")
                self.assertEqual(self.run_cli("--max-age-minutes", "60")[0], 0)
                self.fetch.assert_called_once_with(HOST)
                with closing(sqlite3.connect(self.out)) as db:
                    names = {row[0] for row in db.execute("select name from sqlite_master where type = 'view'")}
                self.assertEqual(names, set(snapshot.VIEW_NAMES))

    def test_bad_max_age_is_a_usage_error(self):
        for value in ("-1", "soon", "nan", "inf"):
            with self.subTest(value=value), redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit) as raised:
                    snapshot.main(["--max-age-minutes", value])
                self.assertEqual(raised.exception.code, 2)
        self.fetch.assert_not_called()


class FailureTests(CliTestCase):
    def assert_one_line_failure(self, stdout: str, stderr: str) -> str:
        self.assertEqual(stdout, "")
        lines = stderr.splitlines()
        self.assertEqual(len(lines), 1, stderr)
        self.assertTrue(lines[0].startswith("snapshot failed: "), stderr)
        self.assertNotIn("Traceback", stderr)
        return lines[0]

    def test_fetch_failure_exits_1_and_keeps_the_old_file(self):
        stamp = self.previous(minutes_ago=120)
        self.fetch.side_effect = snapshot.SnapshotError("ssh to box.test failed with exit code 255:\nPermission denied")
        code, stdout, stderr = self.run_cli("--max-age-minutes", "60")
        self.assertEqual(code, 1)
        line = self.assert_one_line_failure(stdout, stderr)
        self.assertEqual(line, "snapshot failed: ssh to box.test failed with exit code 255: Permission denied")
        self.assertEqual(taken_at(self.out), stamp)
        self.assertEqual(self.files(), ["taxhacker.sqlite"])

    def test_build_failure_exits_1_and_keeps_the_old_file(self):
        stamp = self.previous(minutes_ago=120)
        document = fixture()
        document["counts"]["items"] = 99
        self.fetch.side_effect = lambda host: document
        code, stdout, stderr = self.run_cli()
        self.assertEqual(code, 1)
        self.assertIn("row counts differ from the box", self.assert_one_line_failure(stdout, stderr))
        self.assertEqual(taken_at(self.out), stamp)
        self.assertEqual(self.files(), ["taxhacker.sqlite"])

    def test_os_sqlite_and_interrupt_errors_are_one_line(self):
        cases = (
            (PermissionError(13, "Access is denied", "D:\\x"), "PermissionError: [Errno 13] Access is denied"),
            (sqlite3.IntegrityError("NOT NULL constraint failed: items.id"), "IntegrityError: NOT NULL constraint"),
            (KeyboardInterrupt(), "snapshot failed: KeyboardInterrupt"),
        )
        for error, expected in cases:
            with self.subTest(error=type(error).__name__):
                self.fetch.reset_mock()
                self.fetch.side_effect = error
                code, stdout, stderr = self.run_cli()
                self.assertEqual(code, 1)
                self.assertIn(expected, self.assert_one_line_failure(stdout, stderr))

    def test_unexpected_errors_keep_their_traceback(self):
        for error in (KeyError("counts"), TypeError("bad operand")):
            with self.subTest(error=type(error).__name__):
                self.fetch.side_effect = error
                stdout, stderr = io.StringIO(), io.StringIO()
                with redirect_stdout(stdout), redirect_stderr(stderr), self.assertRaises(type(error)):
                    snapshot.main(["--host", HOST, "--out", str(self.out)])
                self.assertEqual((stdout.getvalue(), stderr.getvalue()), ("", ""))
                self.assertEqual(self.files(), [])

    def test_script_runs_from_the_repo_root_and_fails_in_one_line(self):
        out = Path(self.folder.name) / "script" / "taxhacker.sqlite"
        # a host starting with a dash is refused before ssh starts, so nothing leaves the laptop
        result = subprocess.run(
            [sys.executable, "tools/analysis/snapshot.py", "--host=-oProxyCommand=x", "--out", str(out)],
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            timeout=60,
        )
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertEqual(result.stdout, "")
        self.assertEqual(result.stderr, "snapshot failed: invalid host '-oProxyCommand=x'\n")
        self.assertFalse(out.parent.exists())

    def test_script_prints_a_non_ascii_path_and_host_as_utf8(self):
        out = Path(self.folder.name) / "Māngere’s" / "taxhacker.sqlite"
        snapshot.build(fixture(), out, HOST, ago(5))
        # a cp1252 stdout would turn the macron into "?" without the script's own reconfigure
        env = os.environ | {"PYTHONIOENCODING": "cp1252", "PYTHONUTF8": "0"}
        reused = subprocess.run(
            [sys.executable, "tools/analysis/snapshot.py", "--host", HOST, "--out", str(out), "--max-age-minutes", "60"],
            cwd=REPO_ROOT,
            capture_output=True,
            env=env,
            timeout=60,
        )
        self.assertEqual(reused.returncode, 0, reused.stderr)
        self.assertTrue(reused.stdout.decode("utf-8").startswith(f"reused {out}: host {HOST}"), reused.stdout)
        failed = subprocess.run(
            [sys.executable, "tools/analysis/snapshot.py", "--host=-Māngere", "--out", str(out)],
            cwd=REPO_ROOT,
            capture_output=True,
            env=env,
            timeout=60,
        )
        self.assertEqual(failed.returncode, 1)
        self.assertEqual(failed.stderr.decode("utf-8").splitlines(), ["snapshot failed: invalid host '-Māngere'"])

    def test_script_help(self):
        result = subprocess.run(
            [sys.executable, "tools/analysis/snapshot.py", "--help"],
            cwd=REPO_ROOT,
            capture_output=True,
            text=True,
            timeout=60,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        for option in ("--host", "--out", "--max-age-minutes"):
            self.assertIn(option, result.stdout)


if __name__ == "__main__":
    unittest.main()
