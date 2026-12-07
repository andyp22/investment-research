#!/bin/bash
# Backs up the investment database to a folder outside the Docker volume.
#
# Usage: pnpm run db:backup
#
# Optional environment variables:
#   BACKUP_DIR        Backup folder. Default: /mnt/f/InvestmentAppDbBackups
#   POSTGRES_SERVICE  Docker compose service name. Default: db
#   DATABASE_USER     Default: app
#   DATABASE_NAME     Default: investment
#   KEEP_DAYS         Days to keep daily backups. Default: 14
#
# Backups made on the 1st of a month are kept forever.
set -euo pipefail

script_directory="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$script_directory/.."

backup_directory="${BACKUP_DIR:-/mnt/f/InvestmentAppDbBackups}"
postgres_service="${POSTGRES_SERVICE:-db}"
database_user="${DATABASE_USER:-app}"
database_name="${DATABASE_NAME:-investment}"
keep_days="${KEEP_DAYS:-14}"
timestamp="$(date +%Y%m%d-%H%M%S)"

dump_path="$backup_directory/investment-$timestamp.dump"
snapshots_path="$backup_directory/investment-$timestamp-snapshots.sql.gz"
manifest_path="$backup_directory/investment-$timestamp-manifest.txt"

run_in_database() {
  docker compose exec -T "$postgres_service" "$@"
}

fail() {
  echo "ERROR: $*" >&2
  exit 1
}

# A Windows drive path (/mnt/f) only works while the drive is mounted. Without
# the mount, mkdir would create the folder on the WSL disk and the backup would
# look fine while sitting on the same machine as the database.
if [[ "$backup_directory" =~ ^(/mnt/[a-z])(/|$) ]]; then
  drive_root="${BASH_REMATCH[1]}"
  if ! grep -qs " $drive_root " /proc/mounts; then
    fail "$drive_root is not mounted. Mount the drive or set BACKUP_DIR."
  fi
fi

if ! run_in_database pg_isready -U "$database_user" -d "$database_name" >/dev/null 2>&1; then
  fail "Database is not ready. Run 'docker compose ps' and check POSTGRES_SERVICE."
fi

# The dump must come from the database the app uses. 'docker compose exec' goes to whichever Docker
# engine this shell reaches, and WSL can have two (native dockerd and Docker Desktop). On 2026-12-05
# that silently backed up an empty copy. Compare the server identity both ways and refuse on mismatch.
dump_server_id="$(run_in_database psql -U "$database_user" -d "$database_name" -tAc \
  "select system_identifier from pg_control_system()" | tr -d '\r[:space:]')" \
  || fail "Could not read the dump target's identity. No backup was made."
app_server_id="$(pnpm --silent tsx --env-file=.env.local scripts/db-identity.ts | tr -d '\r[:space:]')" \
  || fail "Could not read the app database identity (scripts/db-identity.ts)."
if [ -z "$dump_server_id" ] || [ "$dump_server_id" != "$app_server_id" ]; then
  fail "Dump target (server $dump_server_id) is not the app database (server $app_server_id). \
Check which Docker engine 'docker compose' reaches. No backup was made."
fi

# Matching identities do not prove the database has data: if the app connection and 'docker compose'
# both reach the same stale engine, both say the same thing and an empty copy would be backed up
# (the 2026-12-05 incident, known issue 45). These two tables always hold data once the app has run.
for required_table in companies price_daily; do
  required_count="$(run_in_database psql -U "$database_user" -d "$database_name" \
    -tAc "select count(*) from (select 1 from $required_table limit 1) as probe" | tr -d '\r[:space:]')" \
    || fail "Could not count rows in $required_table. No backup was made."
  if ! [[ "$required_count" =~ ^[0-9]+$ ]] || [ "$required_count" -eq 0 ]; then
    fail "Table $required_table has 0 rows (or could not be counted: '$required_count'). \
This looks like an empty or stale database. No backup was made."
  fi
done

mkdir -p "$backup_directory"

# 1. Full dump. Write to a temporary name so a failed run leaves no false backup.
echo "Dumping $database_name ..."
run_in_database pg_dump -U "$database_user" -d "$database_name" \
  --format=custom --compress=6 > "$dump_path.partial"

if [ ! -s "$dump_path.partial" ]; then
  rm -f "$dump_path.partial"
  fail "Dump file is empty."
fi

# 2. Check that the dump is readable.
if ! run_in_database pg_restore --list < "$dump_path.partial" > /dev/null; then
  rm -f "$dump_path.partial"
  fail "Dump file failed the readability check."
fi
mv "$dump_path.partial" "$dump_path"

# 3. Small readable copy of data that nothing can rebuild.
run_in_database pg_dump -U "$database_user" -d "$database_name" \
  --data-only --inserts \
  --table=analysis_snapshots --table=positions \
  | gzip > "$snapshots_path.partial"
mv "$snapshots_path.partial" "$snapshots_path"

# 4. Manifest: row counts and checksum, to compare after a restore.
{
  echo "Backup time: $timestamp"
  echo "Database: $database_name"
  echo "Server system_identifier: $dump_server_id"
  for table_name in companies universe_members sec_facts sec_fetch_state \
    price_daily corporate_actions analysis_snapshots positions; do
    row_count="$(run_in_database psql -U "$database_user" -d "$database_name" \
      -tAc "select count(*) from $table_name" | tr -d '\r')"
    echo "$table_name: $row_count"
  done
  sha256sum "$dump_path"
} > "$manifest_path"

# 5. Retention. Delete old daily files. Keep every backup made on the 1st.
find "$backup_directory" -maxdepth 1 -type f -name 'investment-*' \
  -mtime "+$keep_days" ! -name 'investment-??????01-*' -delete

dump_size="$(du -h "$dump_path" | cut -f1)"
echo "Backup complete: $dump_path ($dump_size)"
echo "Manifest: $manifest_path"