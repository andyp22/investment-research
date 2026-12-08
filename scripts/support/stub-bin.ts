import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * Test support for the shell scripts. It builds a folder of fake `docker`, `pnpm`, `sleep` and `date`
 * commands, puts it first on PATH, and runs a script with them. Nothing touches Docker, Postgres or
 * the network. Each fake appends the command it was given to $STUB_LOG, and its behaviour is set by
 * STUB_* environment variables.
 */

const REAL_DATE = spawnSync("bash", ["-c", "command -v date"], { encoding: "utf8" }).stdout.trim();

const DOCKER = `#!/bin/bash
echo "docker $*" >> "$STUB_LOG"
if [ "$1" = "compose" ] && [ "$2" = "up" ]; then exit "\${STUB_DOCKER_UP_STATUS:-0}"; fi
if [ "$1" = "compose" ] && [ "$2" = "exec" ]; then
  shift 4   # compose exec -T SERVICE
  case "$1" in
    pg_isready) exit "\${STUB_DB_READY_STATUS:-0}" ;;
    pg_restore) cat > /dev/null; exit "\${STUB_RESTORE_STATUS:-0}" ;;
    pg_dump)
      case "$*" in
        *--data-only*) echo "INSERT INTO analysis_snapshots VALUES (1);"; exit 0 ;;
        *)
          if [ -z "\${STUB_DUMP_EMPTY:-}" ]; then printf "PGDMP-fake-dump"; fi
          exit "\${STUB_DUMP_STATUS:-0}" ;;
      esac ;;
    psql)
      case "$*" in
        *system_identifier*)
          if [ -n "\${STUB_DUMP_ID_STATUS:-}" ]; then exit "\$STUB_DUMP_ID_STATUS"; fi
          printf "%s\\r\\n" "\${STUB_DUMP_SERVER_ID-111}" ;;
        *"count(*) from "*)
          all_arguments="$*"; table_name="\${all_arguments##*from }"; table_name="\${table_name%%[[:space:]]*}"
          override_name="STUB_COUNT_$table_name"
          if [ -n "\${!override_name+set}" ]; then echo "\${!override_name}"; else echo "\${STUB_COUNT:-42}"; fi
          if [ -n "\${STUB_COUNT_STATUS:-}" ]; then exit "\$STUB_COUNT_STATUS"; fi ;;
        *) echo "\${STUB_COUNT:-42}" ;;
      esac
      exit 0 ;;
  esac
fi
exit 0
`;

const PNPM = `#!/bin/bash
echo "pnpm $*" >> "$STUB_LOG"
case "$*" in
  *db-identity.ts*)
    if [ -n "\${STUB_APP_ID_FAIL:-}" ]; then exit 1; fi
    echo "\${STUB_APP_SERVER_ID-111}"; exit 0 ;;
  *price-sync.ts*) echo "price-sync called: $*"; exit "\${STUB_SYNC_STATUS:-0}" ;;
  *"run ingest facts"*) echo "\${STUB_FACTS_OUTPUT-Done: 10 ok, 0 failed}"; exit "\${STUB_FACTS_STATUS:-0}" ;;
  *snapshot-fundamentals.ts*) echo "Wrote 500 rows"; exit "\${STUB_SNAPSHOT_STATUS:-0}" ;;
  *"run db:backup"*) echo "backup called"; exit "\${STUB_BACKUP_STATUS:-0}" ;;
esac
exit 0
`;

const SLEEP = `#!/bin/bash
echo "sleep $*" >> "$STUB_LOG"
exit 0
`;

/** With STUB_NOW set, every call that does not give its own date behaves as if it were that moment. */
const DATE = `#!/bin/bash
if [ -n "\${STUB_NOW:-}" ]; then
  for argument in "$@"; do
    if [ "$argument" = "-d" ]; then exec ${REAL_DATE} "$@"; fi
  done
  exec ${REAL_DATE} "$@" -d "$STUB_NOW"
fi
exec ${REAL_DATE} "$@"
`;

export interface ScriptRun {
  status: number | null;
  stdout: string;
  stderr: string;
  /** Every fake command that was called, one per line, in order. */
  calls: string[];
  workDirectory: string;
}

export function makeWorkDirectory(): string {
  return mkdtempSync(join(tmpdir(), "shell-test-"));
}

function writeStubs(workDirectory: string): string {
  const binDirectory = join(workDirectory, "bin");
  mkdirSync(binDirectory, { recursive: true });
  const files: Record<string, string> = { docker: DOCKER, pnpm: PNPM, sleep: SLEEP, date: DATE };
  for (const [name, content] of Object.entries(files)) {
    const path = join(binDirectory, name);
    writeFileSync(path, content);
    chmodSync(path, 0o755);
  }
  return binDirectory;
}

export function runScript(
  scriptPath: string,
  options: { workDirectory: string; env?: Record<string, string>; args?: string[] },
): ScriptRun {
  const binDirectory = writeStubs(options.workDirectory);
  const stubLog = join(options.workDirectory, "stub.log");
  writeFileSync(stubLog, ""); // each run starts with an empty call list
  const result = spawnSync("bash", [scriptPath, ...(options.args ?? [])], {
    encoding: "utf8",
    env: {
      PATH: `${binDirectory}:${process.env.PATH}`,
      HOME: options.workDirectory,
      NVM_DIR: join(options.workDirectory, "no-nvm"),
      STUB_LOG: stubLog,
      ...options.env,
    } as unknown as NodeJS.ProcessEnv,
    timeout: 60_000,
  });
  const calls = existsSync(stubLog)
    ? readFileSync(stubLog, "utf8").split("\n").filter((line) => line !== "")
    : [];
  return {
    status: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    calls,
    workDirectory: options.workDirectory,
  };
}
