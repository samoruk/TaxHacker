import base64
import json
import re
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import snapshot

FIXTURE = Path(__file__).with_name("fixtures") / "export.json"
USERS_TS = Path(__file__).resolve().parents[2] / "models" / "users.ts"


def fixture_bytes() -> bytes:
    return FIXTURE.read_bytes()


def completed(argv, returncode=0, stdout=b"", stderr=b""):
    return subprocess.CompletedProcess(argv, returncode, stdout=stdout, stderr=stderr)


def decode_command(command: str) -> str:
    prefix = "bash -c 'eval \"$(printf %s "
    suffix = " | base64 -d)\"'"
    assert command.startswith(prefix) and command.endswith(suffix), command
    return base64.b64decode(command[len(prefix) : -len(suffix)]).decode("utf-8")


class BoxScriptTests(unittest.TestCase):
    def setUp(self):
        self.sql = snapshot.EXPORT_SQL.read_text(encoding="utf-8")
        self.script = snapshot.box_script(self.sql)

    def test_script_is_lf_only_even_from_crlf_sql(self):
        script = snapshot.box_script("select 1;\r\nselect 2;\r\n")
        self.assertNotIn("\r", script)
        self.assertNotIn("\r", self.script)

    def test_script_starts_strict(self):
        self.assertTrue(self.script.startswith("set -euo pipefail\n"))

    def test_commit_comes_from_the_checkout(self):
        self.assertIn("git -C ~/taxhacker rev-parse --short HEAD", self.script)
        self.assertIn('-v commit="$commit"', self.script)

    def test_psql_reads_a_quoted_heredoc(self):
        lines = self.script.split("\n")
        opener = next(line for line in lines if "podman exec" in line)
        self.assertTrue(opener.endswith(f"<<'{snapshot.HEREDOC}'"))
        self.assertEqual(lines[-2], snapshot.HEREDOC)
        self.assertEqual(lines[-1], "")
        body = "\n".join(lines[lines.index(opener) + 1 : -2])
        self.assertEqual(body, self.sql.replace("\r", "").strip("\n"))

    def test_psql_connects_read_only_as_postgres_to_taxhacker(self):
        opener = next(line for line in self.script.split("\n") if "podman exec" in line)
        self.assertIn("podman exec -i", opener)
        self.assertIn("-e PGOPTIONS='-c default_transaction_read_only=on'", opener)
        self.assertIn("-e PGCLIENTENCODING=UTF8", opener)
        self.assertLess(opener.index("PGCLIENTENCODING"), opener.index(snapshot.DB_CONTAINER))
        self.assertIn(snapshot.DB_CONTAINER, opener)
        self.assertIn("-U postgres -d taxhacker", opener)
        self.assertIn("-v ON_ERROR_STOP=1", opener)
        self.assertIn("-X", opener)
        self.assertIn("-tA", opener)

    def test_sql_holding_the_terminator_is_refused(self):
        with self.assertRaises(ValueError):
            snapshot.box_script(f"select 1;\n{snapshot.HEREDOC}\nselect 2;")

    def test_export_sql_is_read_only_and_gated(self):
        sql = self.sql.lower()
        self.assertTrue(sql.lstrip().startswith("begin read only;"))
        self.assertTrue(sql.rstrip().endswith("commit;"))
        self.assertIn(":'commit'", sql)
        self.assertIn("'[]'::json", sql)
        for word in ("insert ", "update ", "delete ", "drop ", "alter ", "truncate ", "create "):
            self.assertNotIn(word, sql)

    def test_export_sql_gates_on_the_self_hosted_user(self):
        email = re.search(r'SELF_HOSTED_USER = \{\s*email: "([^"]+)"', USERS_TS.read_text(encoding="utf-8")).group(1)
        self.assertEqual(email, "taxhacker@localhost")
        sql = " ".join(self.sql.split())
        self.assertIn(f"(select count(*) from users) = 1 and email = '{email}'", sql)
        self.assertIn("json_build_object('users', (select count(*) from users), 'self_hosted', false)", sql)
        self.assertIn("'self_hosted', true", sql)
        self.assertNotIn("'email'", sql)

    def test_export_sql_never_names_private_columns(self):
        sql = self.sql.lower()
        for column in ("description", "note", "extra", "files", "converted_", "analysis", "sessions", ".text"):
            self.assertNotIn(column, sql)


class BoxCommandTests(unittest.TestCase):
    def test_command_round_trips_the_script(self):
        script = "set -euo pipefail\necho 'Ōtaki'\n"
        self.assertEqual(decode_command(snapshot.box_command(script)), script)

    def test_command_strips_carriage_returns(self):
        self.assertEqual(decode_command(snapshot.box_command("echo a\r\necho b\r\n")), "echo a\necho b\n")

    def test_command_is_one_single_quoted_word_for_fish(self):
        command = snapshot.box_command("echo 'quoted'\n")
        inner = command[len("bash -c '") : -1]
        self.assertNotIn("'", inner)


class SshBinaryTests(unittest.TestCase):
    def test_prefers_windows_openssh(self):
        with mock.patch.dict(snapshot.os.environ, {"SystemRoot": r"C:\Windows"}), mock.patch.object(
            snapshot.Path, "is_file", return_value=True
        ):
            self.assertTrue(snapshot.ssh_binary().lower().endswith(r"system32\openssh\ssh.exe"))

    def test_falls_back_to_path(self):
        with mock.patch.object(snapshot.Path, "is_file", return_value=False), mock.patch.object(
            snapshot.shutil, "which", return_value="/usr/bin/ssh"
        ):
            self.assertEqual(snapshot.ssh_binary(), "/usr/bin/ssh")


class RunSqlTests(unittest.TestCase):
    def run_with(self, result=None, side_effect=None):
        with mock.patch.object(snapshot, "ssh_binary", return_value="ssh.exe"), mock.patch.object(
            snapshot.subprocess, "run", return_value=result, side_effect=side_effect
        ) as run:
            output = snapshot.run_sql("box.example", "select 1;")
        return output, run

    def test_argv_and_options(self):
        output, run = self.run_with(completed([], stdout=b"1\n"))
        self.assertEqual(output, b"1\n")
        argv = run.call_args.args[0]
        self.assertEqual(
            argv[:8], ["ssh.exe", "-n", "-T", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "box.example"]
        )
        self.assertEqual(len(argv), 9)
        self.assertIn("select 1;", decode_command(argv[8]))
        kwargs = run.call_args.kwargs
        self.assertIs(kwargs["stdin"], subprocess.DEVNULL)
        self.assertTrue(kwargs["capture_output"])
        self.assertGreater(kwargs["timeout"], 0)
        self.assertNotIn("text", kwargs)
        self.assertNotIn("encoding", kwargs)
        self.assertNotIn("shell", kwargs)

    def test_host_that_looks_like_an_option_is_refused_before_ssh(self):
        for host in ("-oProxyCommand=calc", "-", ""):
            with mock.patch.object(snapshot.subprocess, "run") as run:
                with self.assertRaises(snapshot.SnapshotError) as caught:
                    snapshot.run_sql(host, "select 1;")
            self.assertIn("invalid host", str(caught.exception))
            run.assert_not_called()

    def test_nonzero_exit_raises_with_stderr(self):
        result = completed([], returncode=255, stderr="ssh: connect to host box.example: Ōh no\r\n".encode("utf-8"))
        with self.assertRaises(snapshot.SnapshotError) as caught:
            self.run_with(result)
        self.assertIn("255", str(caught.exception))
        self.assertIn("connect to host box.example: Ōh no", str(caught.exception))

    def test_psql_error_exit_raises(self):
        result = completed([], returncode=3, stderr=b'ERROR:  column "x" does not exist')
        with self.assertRaises(snapshot.SnapshotError) as caught:
            self.run_with(result)
        self.assertIn('column "x" does not exist', str(caught.exception))

    def test_timeout_raises(self):
        with self.assertRaises(snapshot.SnapshotError) as caught:
            self.run_with(side_effect=subprocess.TimeoutExpired(["ssh.exe"], 120))
        self.assertIn("timed out", str(caught.exception))

    def test_missing_ssh_raises(self):
        with self.assertRaises(snapshot.SnapshotError) as caught:
            self.run_with(side_effect=FileNotFoundError("ssh.exe"))
        self.assertIn("cannot start ssh", str(caught.exception))


class ParseExportTests(unittest.TestCase):
    def test_fixture_parses(self):
        document = snapshot.parse_export(fixture_bytes())
        self.assertEqual(document["users"], 1)
        self.assertEqual(document["default_currency"], "NZD")
        self.assertEqual(len(document["transactions"]), document["counts"]["transactions"])
        self.assertEqual(len(document["items"]), document["counts"]["items"])
        self.assertEqual(len(document["categories"]), document["counts"]["categories"])

    def test_non_ascii_round_trips_from_bytes(self):
        raw = json.dumps(json.loads(fixture_bytes()), ensure_ascii=False).encode("utf-8")
        document = snapshot.parse_export(raw + b"\n")
        merchants = {row["merchant"] for row in document["transactions"]}
        self.assertIn("Fresh Choice Ōtaki", merchants)
        self.assertIn("Pak'nSave Kāpiti", merchants)
        products = {row["product_name"] for row in document["items"]}
        self.assertIn("Café Beans 500g", products)
        self.assertIn("Cafe\u0301  beans   500G", products)

    def test_empty_array_is_kept(self):
        self.assertEqual(snapshot.parse_export(fixture_bytes())["projects"], [])

    def test_garbage_output_raises_without_echoing_it(self):
        with self.assertRaises(snapshot.SnapshotError) as caught:
            snapshot.parse_export(b"Welcome to fish, secret-merchant-row\n")
        self.assertNotIn("secret-merchant-row", str(caught.exception))
        self.assertIn("not one JSON document", str(caught.exception))

    def test_trailing_garbage_after_json_raises(self):
        with self.assertRaises(snapshot.SnapshotError):
            snapshot.parse_export(fixture_bytes() + b"\nCOMMIT\n")

    def test_invalid_utf8_raises(self):
        with self.assertRaises(snapshot.SnapshotError) as caught:
            snapshot.parse_export(b'{"merchant": "\xff\xfe"}')
        self.assertIn("not UTF-8", str(caught.exception))

    def test_non_object_raises(self):
        with self.assertRaises(snapshot.SnapshotError):
            snapshot.parse_export(b'[{"merchant": "secret"}]')

    def test_missing_keys_raise_and_name_only_keys(self):
        document = json.loads(fixture_bytes())
        del document["items"]
        del document["counts"]
        with self.assertRaises(snapshot.SnapshotError) as caught:
            snapshot.parse_export(json.dumps(document).encode("utf-8"))
        message = str(caught.exception)
        self.assertIn("counts", message)
        self.assertIn("items", message)
        self.assertNotIn("Ōtaki", message)

    def test_array_key_of_wrong_type_raises(self):
        document = json.loads(fixture_bytes())
        document["projects"] = None
        with self.assertRaises(snapshot.SnapshotError) as caught:
            snapshot.parse_export(json.dumps(document).encode("utf-8"))
        self.assertIn("projects", str(caught.exception))

    def test_row_that_is_not_an_object_raises_naming_only_table_and_index(self):
        for key in snapshot.ARRAY_KEYS:
            for bad in (None, "secret-merchant-row", ["secret-merchant-row"], 7):
                with self.subTest(key=key, bad=bad):
                    document = json.loads(fixture_bytes())
                    document[key].append(bad)
                    index = len(document[key]) - 1
                    with self.assertRaises(snapshot.SnapshotError) as caught:
                        snapshot.parse_export(json.dumps(document).encode("utf-8"))
                    message = str(caught.exception)
                    self.assertEqual(message, f"box output {key} row {index} is not an object")

    def test_more_than_one_user_raises(self):
        with self.assertRaises(snapshot.SnapshotError) as caught:
            snapshot.parse_export(b'{"users": 2}')
        self.assertIn("found 2", str(caught.exception))

    def test_one_user_that_is_not_self_hosted_raises(self):
        with self.assertRaises(snapshot.SnapshotError) as caught:
            snapshot.parse_export(b'{"users": 1, "self_hosted": false}')
        self.assertIn("not the self-hosted user", str(caught.exception))

    def test_self_hosted_must_be_true(self):
        document = json.loads(fixture_bytes())
        for value in (None, 1, "true"):
            document["self_hosted"] = value
            with self.assertRaises(snapshot.SnapshotError, msg=repr(value)):
                snapshot.parse_export(json.dumps(document).encode("utf-8"))

    def test_missing_self_hosted_key_raises(self):
        document = json.loads(fixture_bytes())
        del document["self_hosted"]
        with self.assertRaises(snapshot.SnapshotError) as caught:
            snapshot.parse_export(json.dumps(document).encode("utf-8"))
        self.assertIn("self_hosted", str(caught.exception))

    def test_no_user_raises(self):
        with self.assertRaises(snapshot.SnapshotError) as caught:
            snapshot.parse_export(b'{"users": 0}')
        self.assertIn("found 0", str(caught.exception))

    def test_boolean_users_is_not_one(self):
        document = json.loads(fixture_bytes())
        document["users"] = True
        with self.assertRaises(snapshot.SnapshotError):
            snapshot.parse_export(json.dumps(document).encode("utf-8"))


class FetchTests(unittest.TestCase):
    def test_fetch_sends_export_sql_and_parses(self):
        with mock.patch.object(snapshot, "ssh_binary", return_value="ssh.exe"), mock.patch.object(
            snapshot.subprocess, "run", return_value=completed([], stdout=fixture_bytes())
        ) as run:
            document = snapshot.fetch("box.example")
        self.assertEqual(document["box_commit"], "abc1234")
        script = decode_command(run.call_args.args[0][8])
        self.assertIn("json_build_object", script)
        self.assertIn("begin read only;", script)

    def test_export_sql_that_is_not_utf8_is_a_clean_error_before_ssh(self):
        with tempfile.TemporaryDirectory() as folder:
            bad = Path(folder) / "export.sql"
            bad.write_bytes(b"select '\xff\xfe';\n")
            with mock.patch.object(snapshot, "EXPORT_SQL", bad), mock.patch.object(snapshot, "run_sql") as run_sql:
                with self.assertRaises(snapshot.SnapshotError) as caught:
                    snapshot.fetch("box.example")
        self.assertEqual(str(caught.exception), "export.sql is not UTF-8")
        run_sql.assert_not_called()


if __name__ == "__main__":
    unittest.main()
