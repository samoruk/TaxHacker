#!/usr/bin/env bash
# restore one daily backup: images, database and uploads; the current state is saved aside first
# usage: restore.sh <YYYY-MM-DD | backup dir> [--yes]
set -euo pipefail

APP_DIR=${APP_DIR:-$HOME/taxhacker}
ROOT=${BACKUP_ROOT:-$HOME/taxhacker-backups}
DB_CONTAINER=${DB_CONTAINER:-taxhacker_postgres_1}
APP_CONTAINER=${APP_CONTAINER:-taxhacker_app_1}

arg=${1:-}
[ -n "$arg" ] || { echo "usage: $0 <YYYY-MM-DD | backup dir> [--yes]" >&2; ls "$ROOT/daily" 2>/dev/null; exit 1; }
if [ -d "$arg" ]; then src=$(cd "$arg" && pwd); else src="$ROOT/daily/$arg"; fi
[ -f "$src/db.dump" ] || { echo "no backup at $src" >&2; exit 1; }

echo "checking $src"
(cd "$src" && sha256sum --quiet -c MANIFEST.sha256)
cat "$src/INFO"

if [ "${2:-}" != "--yes" ]; then
  echo
  echo "this replaces the live database and $APP_DIR/data (except data/backups and data/backup-status) with the backup above."
  echo "the current database and data folder are copied to ~/taxhacker-backups/pre-restore-<time>/ first."
  echo "run again with --yes to do it."
  exit 0
fi

stamp=$(date +%Y%m%d-%H%M%S)
aside="$ROOT/pre-restore-$stamp"
mkdir -p "$aside"

echo "loading images that are missing"
for f in "$src"/images/*.tar.zst; do
  zstd -dc "$f" | podman load -q
done

if [ ! -d "$APP_DIR/.git" ]; then
  echo "no app checkout, cloning it from the backup"
  git clone -q "$src/config/code.bundle" "$APP_DIR"
  git -C "$APP_DIR" checkout -q "$(cat "$src/config/commit")"
fi
[ -f "$APP_DIR/.env" ] || cp "$src/config/.env" "$APP_DIR/.env"

cd "$APP_DIR"
if ! podman container exists "$DB_CONTAINER"; then
  podman-compose up -d --no-build postgres
fi
podman start "$DB_CONTAINER" >/dev/null
until podman exec "$DB_CONTAINER" pg_isready -U postgres -q; do sleep 1; done
podman stop "$APP_CONTAINER" >/dev/null 2>&1 || true

echo "saving the current state to $aside"
if podman exec "$DB_CONTAINER" psql -U postgres -tAc "select 1 from pg_database where datname='taxhacker'" | grep -q 1; then
  podman exec "$DB_CONTAINER" pg_dump -U postgres -Fc taxhacker >"$aside/db.dump"
fi
[ -d "$APP_DIR/data" ] && rsync -a --exclude=/backups/ --exclude=/backup-status/ "$APP_DIR/data/" "$aside/data/"

echo "restoring the database"
podman exec "$DB_CONTAINER" psql -U postgres -q -c "drop database if exists taxhacker with (force)" -c "create database taxhacker"
podman exec -i "$DB_CONTAINER" pg_restore -U postgres -d taxhacker --no-owner --exit-on-error <"$src/db.dump"

echo "restoring uploads"
mkdir -p "$APP_DIR/data"
rsync -a --delete --exclude=/backups/ --exclude=/backup-status/ "$src/data/" "$APP_DIR/data/"

podman-compose up -d --no-build
echo "restored $src; the state before the restore is in $aside"
