# Running on the CachyOS box

- app checkout: `~/taxhacker` (branch `me-mods`), rootless Podman, `podman-compose up -d`
- containers come back after a reboot through `podman-restart.service` (user unit, lingering is on)
- port 7331 listens on all interfaces; ufw decides who can reach it
- update: `GIT_COMMIT=$(git rev-parse --short HEAD) podman-compose build app` then
  `podman-compose up -d --no-deps --force-recreate app`; the sidebar footer shows that hash (`build unknown` when
  `GIT_COMMIT` was not set)

## Daily backup

`taxhacker-backup.timer` runs `backup.sh` at 03:00 (catches up after downtime). Each day is one folder in
`~/taxhacker-backups/daily/YYYY-MM-DD/`:

| file | what | restore with |
|---|---|---|
| `db.dump` | `pg_dump -Fc` of the database | `restore.sh`, or `pg_restore` |
| `data/` | uploads and reports, hardlinked to the day before | `restore.sh`, or copy back |
| `taxhacker-export.zip` | the app's own export (Settings → Backups) | Settings → Backups → restore |
| `images/` | `podman save` of the app and Postgres images, zstd | `zstd -dc f \| podman load` |
| `config/` | `.env`, compose file, git bundle of all branches, commit id | `git clone config/code.bundle` |
| `restore.sh` | the restore script as it was that day | |
| `MANIFEST.sha256`, `INFO` | checksums and counts | |

Kept: the last 30 days plus the first backup of each of the last 12 months. Images are stored once per
image id under `~/taxhacker-backups/images/` and hardlinked into each day.

Reports (Reports in the sidebar) live under `data/uploads/<email>/reports/`, so `data/` and the app export
cover them.

Logs: `journalctl --user -u taxhacker-backup`. Run now: `systemctl --user start taxhacker-backup`.

## Backup status

`backup.sh` ends every run, failed or not, through its `EXIT` trap, which writes
`~/taxhacker/data/backup-status/box.json` (temp file, then `mv`):

```json
{"day": "2026-12-05", "finishedAt": "2026-12-05T03:04:12+13:00", "ok": true, "warnings": [], "lastOkDay": "2026-12-05"}
```

`ok` comes from the exit code; a failed run keeps `lastOkDay` from the previous file. The sidebar footer reads it
as "Backup <age>": age since the last good backup, amber after 30 h, red after 54 h or when the last run failed.

The laptop copy (`deploy/laptop/README.md`) writes `laptop.json` next to it after each pull (`day` = newest day
held on the laptop, `ok`, `pulledAt`, `host`), shown as "laptop <age>": amber after 3 days, red after 8 days or
when the last pull failed.

`backup-status/` sits next to `uploads/`, not inside it, so the app export never includes it; `backup.sh` leaves
it out of the `data/` snapshot and `restore.sh` neither saves nor overwrites it.

## Restore

```bash
~/taxhacker/deploy/box/restore.sh 2026-11-29         # checks the backup and says what it would do
~/taxhacker/deploy/box/restore.sh 2026-11-29 --yes   # does it
```

It verifies checksums, loads the images, saves the current database and `data/` to
`~/taxhacker-backups/pre-restore-<time>/`, restores the database and uploads, and starts the containers.
On a fresh machine copy a day folder over and run its own `restore.sh <folder> --yes`: it clones the code
from the bundle and takes `.env` from the backup.

## Install (once)

```bash
mkdir -p ~/.config/systemd/user
ln -sf ~/taxhacker/deploy/box/taxhacker-backup.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now podman-restart.service taxhacker-backup.timer
```
