#!/usr/bin/env bash
# daily backup: database dump, the app's own export, uploads snapshot, container images, config and code
set -euo pipefail

APP_DIR=${APP_DIR:-$HOME/taxhacker}
ROOT=${BACKUP_ROOT:-$HOME/taxhacker-backups}
DB_CONTAINER=${DB_CONTAINER:-taxhacker_postgres_1}
APP_URL=${APP_URL:-http://127.0.0.1:7331}
KEEP_DAILY=${KEEP_DAILY:-30}
KEEP_MONTHLY=${KEEP_MONTHLY:-12}
IMAGES=(localhost/taxhacker-memods:latest docker.io/library/postgres:17-alpine)

umask 077
day=$(date +%F)
dest="$ROOT/daily/$day"
work="$ROOT/daily/.$day.partial"
warnings=()

mkdir -p "$ROOT/daily" "$ROOT/images"
rm -rf "$work"
mkdir -p "$work/config" "$work/images" "$work/data"
prev=$(find "$ROOT/daily" -mindepth 1 -maxdepth 1 -type d -name '????-??-??' ! -name "$day" | sort | tail -1)

echo "database dump"
podman exec "$DB_CONTAINER" pg_dump -U postgres -Fc taxhacker >"$work/db.dump"
# prove the dump restores: load it into a scratch database and count rows there
psql=(podman exec -i "$DB_CONTAINER" psql -U postgres -q -v ON_ERROR_STOP=1)
"${psql[@]}" -c "drop database if exists taxhacker_backup_check" -c "create database taxhacker_backup_check"
podman exec -i "$DB_CONTAINER" pg_restore -U postgres -d taxhacker_backup_check --no-owner --exit-on-error <"$work/db.dump"
counts=$("${psql[@]}" -d taxhacker_backup_check -tA -F ' ' -c "select (select count(*) from transactions), (select count(*) from transactionitems), (select count(*) from files)")
"${psql[@]}" -c "drop database taxhacker_backup_check"

echo "uploads and reports snapshot"
# hardlinks against the previous day, so unchanged receipts take no extra space
link=()
[ -n "$prev" ] && [ -d "$prev/data" ] && link=(--link-dest="$prev/data")
rsync -a --delete --exclude=/backups/ "${link[@]}" "$APP_DIR/data/" "$work/data/"

echo "app export"
if ! curl -fsS --max-time 600 -o "$work/taxhacker-export.zip" "$APP_URL/settings/backups/data"; then
  rm -f "$work/taxhacker-export.zip"
  warnings+=("app export failed: app not reachable at $APP_URL")
fi

echo "images"
for ref in "${IMAGES[@]}"; do
  id=$(podman image inspect --format '{{.Id}}' "$ref")
  store="$ROOT/images/$(echo "$ref" | tr '/:' '__')-${id:0:12}.tar.zst"
  if [ ! -s "$store" ]; then
    podman save "$ref" | zstd -q -T0 -o "$store.tmp"
    mv "$store.tmp" "$store"
  fi
  ln -f "$store" "$work/images/"
done

echo "config and code"
cp "$APP_DIR/.env" "$APP_DIR/docker-compose.yml" "$work/config/"
git -C "$APP_DIR" bundle create "$work/config/code.bundle" --all 2>/dev/null
git -C "$APP_DIR" rev-parse HEAD >"$work/config/commit"
cp "$APP_DIR/deploy/box/restore.sh" "$work/restore.sh"
chmod 700 "$work/restore.sh"

{
  echo "created $(date -Is)"
  echo "commit $(cat "$work/config/commit")"
  echo "restored check: transactions items files = $counts"
  echo "files in data/uploads $(find "$work/data/uploads" -type f | wc -l)"
  for w in "${warnings[@]}"; do echo "WARNING $w"; done
} >"$work/INFO"
(cd "$work" && find . -path ./data -prune -o -type f ! -name MANIFEST.sha256 -print0 | sort -z | xargs -0 sha256sum) >"$work/MANIFEST.sha256"

rm -rf "$dest"
mv "$work" "$dest"
echo "saved $dest ($(du -sh "$dest" | cut -f1) apparent, shared files counted once per day)"

# keep the newest KEEP_DAILY days plus the first backup of each of the last KEEP_MONTHLY months
mapfile -t days < <(find "$ROOT/daily" -mindepth 1 -maxdepth 1 -type d -name '????-??-??' -printf '%f\n' | sort)
declare -A keep=()
start=$((${#days[@]} > KEEP_DAILY ? ${#days[@]} - KEEP_DAILY : 0))
for d in "${days[@]:start}"; do keep[$d]=1; done
declare -A month_first=()
for d in "${days[@]}"; do [ -z "${month_first[${d:0:7}]:-}" ] && month_first[${d:0:7}]=$d; done
mapfile -t months < <(printf '%s\n' "${!month_first[@]}" | sort | tail -n "$KEEP_MONTHLY")
for m in "${months[@]}"; do keep[${month_first[$m]}]=1; done
for d in "${days[@]}"; do
  if [ -z "${keep[$d]:-}" ]; then
    echo "pruning $d"
    rm -rf "${ROOT:?}/daily/$d"
  fi
done
find "$ROOT/images" -maxdepth 1 -name '*.tar.zst' -links 1 -delete

for w in "${warnings[@]}"; do echo "WARNING $w" >&2; done
[ ${#warnings[@]} -eq 0 ]
