#!/bin/bash
# Nightly job: price sync, SEC facts refresh, fundamentals snapshot, then database backup.
# Called by Windows Task Scheduler.
#
# Usage: bash scripts/nightly.sh
#
# Optional environment variables:
#   NIGHTLY_SYNC_ARGS   Arguments for price-sync.ts. Default: --run
#                       Set it to an empty string for a dry run (no Tiingo requests).
#   NIGHTLY_SNAPSHOT_ARGS  Extra arguments for snapshot-fundamentals.ts.
#                       Default: --write when the sync runs with --run, otherwise empty (dry run).
#   NIGHTLY_LOG_DIR     Log folder. Default: data (files data/price-sync-*.log are gitignored)
#
# Exit code 0: every step succeeded.
# Exit code 1: the sync stopped early, a facts refresh, the snapshot or the backup failed, or the database was not ready.
# The facts refresh, the snapshot and the backup run even when the sync stops early. The snapshot uses SEC facts only,
# and a missed day cannot be rebuilt for the forward test.
set -uo pipefail

script_directory="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$script_directory/.."

# A non-interactive shell does not load nvm, so load it here.
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
if [ -s "$NVM_DIR/nvm.sh" ]; then
  # shellcheck disable=SC1091
  . "$NVM_DIR/nvm.sh"
fi

sync_args="${NIGHTLY_SYNC_ARGS---run}"
log_directory="${NIGHTLY_LOG_DIR:-data}"
# The snapshot is dated with the Eastern date of the evening the run starts. That gives one row
# set per evening in every season. The UTC date would shift by a day twice a year.
snapshot_date="$(TZ=America/New_York date +%F)"
if [[ " $sync_args " == *" --run "* ]]; then
  snapshot_default="--write"
else
  snapshot_default=""
fi
snapshot_args="${NIGHTLY_SNAPSHOT_ARGS-$snapshot_default}"
mkdir -p "$log_directory"
log_path="$log_directory/price-sync-$(TZ=America/New_York date +%F).log"

log() {
  echo "$(date -u +%FT%TZ) nightly: $*" | tee -a "$log_path"
}

# One run at a time. A pass takes about 10 hours.
exec 9> "$log_directory/nightly.lock"
if ! flock -n 9; then
  log "Another nightly run is still going. Exiting."
  exit 1
fi

log "Started. Sync arguments: '${sync_args}'."

# 1. Start the database and wait for it (Docker Desktop must already be running).
if ! docker compose up -d db >> "$log_path" 2>&1; then
  log "ERROR: docker compose up failed. Is Docker Desktop running?"
  exit 1
fi
database_ready=false
for attempt in $(seq 1 60); do
  if docker compose exec -T db pg_isready -U app -d investment > /dev/null 2>&1; then
    database_ready=true
    break
  fi
  sleep 5
done
if [ "$database_ready" != true ]; then
  log "ERROR: the database was not ready after 5 minutes."
  exit 1
fi

# 2. The job refuses to start in the first 3 hours (UTC) of a month.
#    In winter, 7 pm Eastern is 00:00 UTC, so the last evening of a month lands there.
if [ "$(date -u +%d)" = "01" ] && [ "$(date -u +%H)" -lt 3 ]; then
  wait_seconds=$(( $(date -u -d "$(date -u +%F) 03:00:30" +%s) - $(date -u +%s) ))
  log "First 3 hours of a UTC month. Waiting ${wait_seconds} seconds."
  sleep "$wait_seconds"
fi

# 3. Price sync. Output goes to the log and to the console.
# shellcheck disable=SC2086
pnpm tsx --env-file=.env.local scripts/price-sync.ts $sync_args 2>&1 | tee -a "$log_path"
sync_status=${PIPESTATUS[0]}
log "Price sync exit code: $sync_status"

# 4. SEC facts refresh, so the snapshot sees new filings. --max-age-days=7 skips companies fetched
#    in the last 7 days, so each company is refreshed about weekly, and a failed company is retried the
#    next night. Skipped on a dry run, because it writes to the database.
facts_status=0
if [[ " $sync_args " == *" --run "* ]]; then
  facts_output="$(mktemp)"
  pnpm run ingest facts --all --max-age-days=7 2>&1 | tee -a "$log_path" "$facts_output"
  facts_status=${PIPESTATUS[0]}
  # ingest.ts exits 0 even when some companies fail. Read its "Done: N ok, M failed" line.
  facts_failed="$(sed -nE 's/^Done: [0-9]+ ok, ([0-9]+) failed.*/\1/p' "$facts_output" | tail -n 1)"
  rm -f "$facts_output"
  if [ "$facts_status" -eq 0 ] && [ "${facts_failed:-0}" -gt 0 ]; then
    log "SEC facts refresh: ${facts_failed} companies failed. They are retried tomorrow."
    facts_status=1
  fi
else
  log "Dry run: SEC facts refresh skipped."
fi
log "SEC facts exit code: $facts_status"

# 5. Fundamentals snapshot for the forward test. SEC facts only, so it runs whatever the sync did.
#    The script prints a note about "a past as-of date". Ignore it here: the date is today in Eastern time.
log "Snapshot as-of $snapshot_date. Arguments: '${snapshot_args}'."
# shellcheck disable=SC2086
pnpm tsx --env-file=.env.local scripts/snapshot-fundamentals.ts "$snapshot_date" $snapshot_args 2>&1 | tee -a "$log_path"
snapshot_status=${PIPESTATUS[0]}
log "Snapshot exit code: $snapshot_status"

# 6. Backup, whatever the earlier steps did. It runs after the snapshot, so it includes the new rows.
pnpm run db:backup 2>&1 | tee -a "$log_path"
backup_status=${PIPESTATUS[0]}
log "Backup exit code: $backup_status"

# 7. Summary: the lines worth reading first.
log "Summary lines from this log:"
grep -E "Done\.|Stopping the run|HTTP 4|parse failed|likely delisted|need a refresh|^Done: |Wrote [0-9]+ rows" "$log_path" | tail -n 10

if [ "$sync_status" -ne 0 ] || [ "$facts_status" -ne 0 ] || [ "$snapshot_status" -ne 0 ] || [ "$backup_status" -ne 0 ]; then
  log "RESULT: FAILED (sync=$sync_status, facts=$facts_status, snapshot=$snapshot_status, backup=$backup_status)"
  exit 1
fi
log "RESULT: OK"
