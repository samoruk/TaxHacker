import base64
import json
import os
import shutil
import subprocess
from pathlib import Path

DEFAULT_HOST = "192.168.42.190"
EXPORT_SQL = Path(__file__).with_name("export.sql")
DB_CONTAINER = "taxhacker_postgres_1"
HEREDOC = "TAXHACKER_EXPORT_SQL"
SSH_TIMEOUT_SECONDS = 120
REQUIRED_KEYS = ("box_commit", "users", "default_currency", "counts", "transactions", "items", "categories", "projects")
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
        f"podman exec -i -e PGOPTIONS='-c default_transaction_read_only=on' {DB_CONTAINER} "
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
    argv = [ssh_binary(), "-n", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", host, box_command(box_script(sql))]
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
    missing = [key for key in REQUIRED_KEYS if key not in document]
    if missing:
        raise SnapshotError(f"box output is missing keys: {', '.join(missing)}")
    if not isinstance(document["counts"], dict):
        raise SnapshotError("box output key counts is not an object")
    wrong = [key for key in ARRAY_KEYS if not isinstance(document[key], list)]
    if wrong:
        raise SnapshotError(f"box output keys are not arrays: {', '.join(wrong)}")
    return document


def fetch(host: str) -> dict:
    return parse_export(run_sql(host, EXPORT_SQL.read_text(encoding="utf-8")))
