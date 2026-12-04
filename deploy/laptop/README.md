# Laptop copy of the box backups

`pull-backup.ps1` copies the newest daily backup from the box (`~/taxhacker-backups/daily/YYYY-MM-DD`, see
`deploy/box/README.md`) to this laptop, so a dead box disk does not take every backup with it. A scheduled task
runs it every morning at 09:00.

Needs pwsh 7.4+, Windows OpenSSH (`ssh`/`scp` in `C:\Windows\System32\OpenSSH`) with a key that logs in to the box
without a prompt, and `C:\Windows\System32\tar.exe`.

## What a run does

- lists the finished days on the box and pulls the newest one when it is newer than everything already pulled
  (a missed day is not back-filled; `-Day YYYY-MM-DD` pulls a given day)
- fetches the day's checksums over ssh: `MANIFEST.sha256` for the top-level files and a fresh `sha256sum` of
  every file under `data/`
- files with the same path and checksum as in the previous pulled day become hardlinks to it (after checking the
  older copy still matches); the rest arrive as one `tar` stream over ssh
- container images go to the shared `images\` folder, copied with `scp` only when the file name is new and
  checked against the manifest once, when copied
- every file of the day is checked with `Get-FileHash`; the day is written into `.<day>.partial` and renamed to
  `<day>` only when all match, so a failed run leaves no day folder
- keeps the last 14 pulled days plus the first pulled day of each of the last 12 months, and deletes images
  that no kept day needs
- writes `~/taxhacker/data/backup-status/laptop.json` on the box (`day` = newest day held on the laptop, `ok`
  false after a failed run), which the app's sidebar shows as the laptop backup age
- appends one line to `<destination>\pull.log`; exits 1 on failure

Each day folder holds the box files except `images/` (`db.dump`, `data/`, `taxhacker-export.zip`, `config/`
with `.env`, `restore.sh`, `INFO`, `MANIFEST.sha256`) plus `FILES.sha256`, the checksum of every file pulled.

```powershell
.\pull-backup.ps1 -WhatIf                       # what it would pull, keep, prune and delete; changes nothing
.\pull-backup.ps1                               # pull now
.\pull-backup.ps1 -Verify 2026-12-05            # re-check a pulled day and its images
Get-Content D:\backups\taxhacker\pull.log -Tail 5
```

## Disk use

A day adds about 40 MB that is new (app export, database dump, git bundle, changed uploads); unchanged uploads
are hardlinked, so they take space once. Each app image the kept days refer to takes about 350 MB, Postgres
about 110 MB. With a deploy every few days that is roughly 2-5 GB; the first pull is about 520 MB.

## Restore from the laptop

Assemble a pulled day into a folder `restore.sh` accepts (the day plus the images its manifest lists, all
checked again after the copy):

```powershell
.\pull-backup.ps1 -Assemble 2026-12-05 -To D:\tmp\restore-2026-12-05
scp -r D:\tmp\restore-2026-12-05 192.168.42.190:restore-2026-12-05
```

On the box (or a fresh machine), from that folder; the exec bit is lost on Windows, so call it with `bash`:

```bash
cd ~/restore-2026-12-05
bash restore.sh .         # checks the manifest and shows what it would do; changes nothing
bash restore.sh . --yes   # replaces the live database and data/
sha256sum --quiet -c FILES.sha256   # optional: also checks every file under data/
```

## Schedule and destination

```powershell
.\register-task.ps1                                   # D:\backups\taxhacker, daily at 09:00
.\register-task.ps1 -Destination E:\taxhacker-backups # another destination
.\register-task.ps1 -WhatIf                           # shows what it would do
```

The task runs only while you are logged on (the ssh key is not available otherwise) and starts late when the
laptop was off or asleep at 09:00. The destination is created with an ACL for your user only (`icacls`), since
it holds `.env` and `db.dump`.

To change the destination, run `register-task.ps1 -Destination <new>` again (it replaces the task) and move or
delete the old folder; a new destination starts with a full pull. `pull-backup.ps1` also takes `-BoxHost`,
`-BoxRoot`, `-BoxStatusDir`, `-KeepDaily` and `-KeepMonthly`.
