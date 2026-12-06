import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { makeWorkDirectory, runScript, type ScriptRun } from "./support/stub-bin";

const SCRIPT = resolve(__dirname, "nightly.sh");

let workDirectory: string;
let logDirectory: string;

beforeEach(() => {
  workDirectory = makeWorkDirectory();
  logDirectory = join(workDirectory, "logs");
});

const nightly = (env: Record<string, string> = {}): ScriptRun =>
  runScript(SCRIPT, { workDirectory, env: { NIGHTLY_LOG_DIR: logDirectory, ...env } });

const logText = (): string =>
  readdirSync(logDirectory)
    .filter((name) => name.endsWith(".log"))
    .map((name) => readFileSync(join(logDirectory, name), "utf8"))
    .join("");

const called = (run: ScriptRun, fragment: string): boolean => run.calls.some((call) => call.includes(fragment));
const firstIndex = (run: ScriptRun, fragment: string): number => run.calls.findIndex((call) => call.includes(fragment));

describe("nightly.sh: a good run", () => {
  it("runs the sync, the facts refresh, the snapshot and the backup, in that order, and ends OK", () => {
    const run = nightly();
    expect(run.status).toBe(0);
    const order = ["price-sync.ts", "run ingest facts", "snapshot-fundamentals.ts", "run db:backup"].map((fragment) =>
      firstIndex(run, fragment),
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((first, second) => first - second)).toEqual(order);
    expect(logText()).toContain("RESULT: OK");
  });

  it("starts the database before anything else, and waits until it is ready", () => {
    const run = nightly();
    expect(run.calls[0]).toBe("docker compose up -d db");
    expect(firstIndex(run, "pg_isready")).toBeLessThan(firstIndex(run, "price-sync.ts"));
  });

  it("syncs with --run by default, and refreshes facts for companies older than 7 days", () => {
    const run = nightly();
    expect(run.calls.find((call) => call.includes("price-sync.ts"))).toMatch(/price-sync\.ts --run$/);
    expect(called(run, "pnpm run ingest facts --all --max-age-days=7")).toBe(true);
  });

  it("writes the snapshot with --write, dated with the Eastern date", () => {
    const run = nightly({ STUB_NOW: "2026-12-06T02:00:00Z" }); // 9 pm on 5 December in New York
    expect(run.calls.find((call) => call.includes("snapshot-fundamentals.ts"))).toMatch(
      /snapshot-fundamentals\.ts 2026-12-05 --write$/,
    );
  });

  it("keeps the Eastern date in summer too, when New York is four hours behind", () => {
    const run = nightly({ STUB_NOW: "2026-07-01T02:00:00Z" }); // 10 pm on 30 June
    expect(run.calls.find((call) => call.includes("snapshot-fundamentals.ts"))).toContain("2026-06-30 --write");
    expect(existsSync(join(logDirectory, "price-sync-2026-06-30.log"))).toBe(true);
  });

  it("appends to the day's log, so two runs on the same evening keep both", () => {
    nightly({ STUB_NOW: "2026-12-06T02:00:00Z" });
    nightly({ STUB_NOW: "2026-12-06T03:30:00Z" });
    expect(logText().match(/RESULT: OK/g)).toHaveLength(2);
  });

  it("prints the lines worth reading first", () => {
    nightly();
    const text = logText();
    expect(text).toContain("Summary lines from this log:");
    expect(text).toMatch(/Done: 10 ok, 0 failed/);
    expect(text).toMatch(/Wrote 500 rows/);
  });
});

describe("nightly.sh: arguments", () => {
  it("passes NIGHTLY_SYNC_ARGS to the sync, and still refreshes facts when it contains --run", () => {
    const run = nightly({ NIGHTLY_SYNC_ARGS: "--run --max=5" });
    expect(run.calls.find((call) => call.includes("price-sync.ts"))).toMatch(/price-sync\.ts --run --max=5$/);
    expect(called(run, "run ingest facts")).toBe(true);
  });

  it("is a dry run when NIGHTLY_SYNC_ARGS is empty: no facts refresh, no --write, but still a backup", () => {
    const run = nightly({ NIGHTLY_SYNC_ARGS: "" });
    expect(run.status).toBe(0);
    expect(called(run, "run ingest facts")).toBe(false);
    expect(run.calls.find((call) => call.includes("snapshot-fundamentals.ts"))).not.toContain("--write");
    expect(called(run, "run db:backup")).toBe(true);
    expect(logText()).toContain("Dry run: SEC facts refresh skipped.");
  });

  it("does not take --run inside another word as a real run", () => {
    const run = nightly({ NIGHTLY_SYNC_ARGS: "--running" });
    expect(called(run, "run ingest facts")).toBe(false);
  });

  it("uses NIGHTLY_SNAPSHOT_ARGS as given, including an empty value", () => {
    const custom = nightly({ NIGHTLY_SNAPSHOT_ARGS: "--strict --write" });
    expect(custom.calls.find((call) => call.includes("snapshot-fundamentals.ts"))).toMatch(/ --strict --write$/);
    const empty = nightly({ NIGHTLY_SNAPSHOT_ARGS: "" });
    expect(empty.calls.find((call) => call.includes("snapshot-fundamentals.ts"))).not.toContain("--write");
  });
});

describe("nightly.sh: a failed step does not stop the others", () => {
  it("runs the facts refresh, the snapshot and the backup after a sync that stopped early", () => {
    const run = nightly({ STUB_SYNC_STATUS: "1" });
    expect(run.status).toBe(1);
    expect(called(run, "run ingest facts")).toBe(true);
    expect(called(run, "snapshot-fundamentals.ts")).toBe(true);
    expect(called(run, "run db:backup")).toBe(true);
    expect(logText()).toContain("RESULT: FAILED (sync=1, facts=0, snapshot=0, backup=0)");
  });

  it("fails when the snapshot fails, and still backs up", () => {
    const run = nightly({ STUB_SNAPSHOT_STATUS: "2" });
    expect(run.status).toBe(1);
    expect(called(run, "run db:backup")).toBe(true);
    expect(logText()).toContain("RESULT: FAILED (sync=0, facts=0, snapshot=2, backup=0)");
  });

  it("fails when the backup fails", () => {
    const run = nightly({ STUB_BACKUP_STATUS: "1" });
    expect(run.status).toBe(1);
    expect(logText()).toContain("RESULT: FAILED (sync=0, facts=0, snapshot=0, backup=1)");
  });

  it("fails when the facts refresh exits non-zero", () => {
    const run = nightly({ STUB_FACTS_STATUS: "1" });
    expect(run.status).toBe(1);
    expect(logText()).toContain("facts=1");
  });

  it("reports every failure in the one RESULT line", () => {
    const run = nightly({ STUB_SYNC_STATUS: "1", STUB_SNAPSHOT_STATUS: "1", STUB_BACKUP_STATUS: "1" });
    expect(run.status).toBe(1);
    expect(logText()).toContain("RESULT: FAILED (sync=1, facts=0, snapshot=1, backup=1)");
  });
});

describe("nightly.sh: companies that failed the facts refresh", () => {
  // ingest.ts exits 0 even when some companies fail, so the script reads its "Done:" line.
  it("counts as a failed night when some companies failed, though the command exited 0", () => {
    const run = nightly({ STUB_FACTS_OUTPUT: "Done: 495 ok, 5 failed (AAA, BBB, CCC, DDD, EEE)" });
    expect(run.status).toBe(1);
    const text = logText();
    expect(text).toContain("SEC facts refresh: 5 companies failed. They are retried tomorrow.");
    expect(text).toContain("facts=1");
  });

  it("counts a single failed company as a failed night", () => {
    const run = nightly({ STUB_FACTS_OUTPUT: "Done: 499 ok, 1 failed (AAA)" });
    expect(run.status).toBe(1);
    expect(logText()).toContain("SEC facts refresh: 1 companies failed.");
  });

  it("is fine when none failed", () => {
    expect(nightly({ STUB_FACTS_OUTPUT: "Done: 500 ok, 0 failed" }).status).toBe(0);
  });

  it("reads the last Done line when there are several", () => {
    const run = nightly({ STUB_FACTS_OUTPUT: "Done: 1 ok, 9 failed\nDone: 10 ok, 0 failed" });
    expect(run.status).toBe(0);
  });

  it("does not fail the night over a Done line it cannot read", () => {
    expect(nightly({ STUB_FACTS_OUTPUT: "something else happened" }).status).toBe(0);
  });

  it("reads a double-digit failure count whole", () => {
    nightly({ STUB_FACTS_OUTPUT: "Done: 480 ok, 20 failed (many)" });
    expect(logText()).toContain("SEC facts refresh: 20 companies failed.");
  });
});

describe("nightly.sh: the database", () => {
  it("stops, and runs nothing else, when docker compose up fails", () => {
    const run = nightly({ STUB_DOCKER_UP_STATUS: "1" });
    expect(run.status).toBe(1);
    expect(logText()).toMatch(/ERROR: docker compose up failed/);
    expect(called(run, "price-sync.ts")).toBe(false);
    expect(called(run, "run db:backup")).toBe(false);
  });

  it("asks once, and does not wait, when the database is ready at the first try", () => {
    const run = nightly();
    expect(run.calls.filter((call) => call.includes("pg_isready"))).toHaveLength(1);
    expect(run.calls.filter((call) => call === "sleep 5")).toEqual([]);
  });

  it("gives up after 60 tries, 5 seconds apart, when the database never gets ready", () => {
    const run = nightly({ STUB_DB_READY_STATUS: "1" });
    expect(run.status).toBe(1);
    expect(logText()).toMatch(/database was not ready after 5 minutes/);
    expect(run.calls.filter((call) => call.includes("pg_isready"))).toHaveLength(60);
    expect(run.calls.filter((call) => call === "sleep 5")).toHaveLength(60);
    expect(called(run, "price-sync.ts")).toBe(false);
  });
});

describe("nightly.sh: the start of a UTC month", () => {
  const sleeps = (run: ScriptRun) => run.calls.filter((call) => call.startsWith("sleep ") && call !== "sleep 5");

  it("waits until 03:00:30 UTC when it starts in the first 3 hours of the 1st", () => {
    const run = nightly({ STUB_NOW: "2026-12-01T01:00:00Z" });
    expect(sleeps(run)).toEqual(["sleep 7230"]);
    expect(logText()).toContain("Waiting 7230 seconds.");
    expect(firstIndex(run, "sleep 7230")).toBeLessThan(firstIndex(run, "price-sync.ts"));
  });

  it("waits the few seconds that are left just before 03:00", () => {
    expect(sleeps(nightly({ STUB_NOW: "2026-12-01T02:59:59Z" }))).toEqual(["sleep 31"]);
  });

  it("does not wait from 03:00 on, or on any other day", () => {
    expect(sleeps(nightly({ STUB_NOW: "2026-12-01T03:00:00Z" }))).toEqual([]);
    expect(sleeps(nightly({ STUB_NOW: "2026-12-02T01:00:00Z" }))).toEqual([]);
    expect(sleeps(nightly({ STUB_NOW: "2026-11-30T23:59:59Z" }))).toEqual([]);
  });

  it("waits at the very start of the 1st (00:00 UTC), as in winter at 7 pm New York", () => {
    expect(sleeps(nightly({ STUB_NOW: "2026-12-01T00:00:00Z" }))).toEqual(["sleep 10830"]);
  });
});

describe("nightly.sh: one run at a time", () => {
  it("exits at once, doing nothing, when another run holds the lock", async () => {
    const { mkdirSync } = await import("node:fs");
    mkdirSync(logDirectory, { recursive: true });
    const holder = spawn("flock", ["-n", join(logDirectory, "nightly.lock"), "sleep", "20"], { stdio: "ignore" });
    try {
      await new Promise((resolveWait) => setTimeout(resolveWait, 500));
      const run = nightly();
      expect(run.status).toBe(1);
      expect(logText()).toContain("Another nightly run is still going. Exiting.");
      expect(run.calls).toEqual([]);
    } finally {
      holder.kill();
    }
  });

  it("can run again once the first run has finished", () => {
    expect(nightly().status).toBe(0);
    expect(nightly().status).toBe(0);
  });
});
