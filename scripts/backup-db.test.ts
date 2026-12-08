import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { makeWorkDirectory, runScript } from "./support/stub-bin";

const SCRIPT = resolve(__dirname, "backup-db.sh");

let workDirectory: string;
let backupDirectory: string;

beforeEach(() => {
  workDirectory = makeWorkDirectory();
  backupDirectory = join(workDirectory, "backups");
});

const backup = (env: Record<string, string> = {}) =>
  runScript(SCRIPT, { workDirectory, env: { BACKUP_DIR: backupDirectory, ...env } });

const filesIn = (directory: string) => (existsSync(directory) ? readdirSync(directory).sort() : []);
const dumpsIn = (directory: string) => filesIn(directory).filter((name) => name.endsWith(".dump"));

describe("backup-db.sh: a good run", () => {
  it("writes a dump, a snapshots copy and a manifest, and leaves no temporary file", () => {
    const run = backup();
    expect(run.status).toBe(0);
    const names = filesIn(backupDirectory);
    expect(names.filter((name) => /^investment-\d{8}-\d{6}\.dump$/.test(name))).toHaveLength(1);
    expect(names.filter((name) => name.endsWith("-snapshots.sql.gz"))).toHaveLength(1);
    expect(names.filter((name) => name.endsWith("-manifest.txt"))).toHaveLength(1);
    expect(names.filter((name) => name.includes(".partial"))).toEqual([]);
    expect(run.stdout).toMatch(/Backup complete: .*\.dump/);
  });

  it("stores what the database dump printed", () => {
    backup();
    const dump = readFileSync(join(backupDirectory, dumpsIn(backupDirectory)[0]!), "utf8");
    expect(dump).toBe("PGDMP-fake-dump");
  });

  it("records the server identity, the row counts and a checksum in the manifest", () => {
    backup({ STUB_DUMP_SERVER_ID: "7712664826320961574", STUB_APP_SERVER_ID: "7712664826320961574", STUB_COUNT: "9" });
    const manifestName = filesIn(backupDirectory).find((name) => name.endsWith("-manifest.txt"))!;
    const manifest = readFileSync(join(backupDirectory, manifestName), "utf8");
    expect(manifest).toContain("Database: investment");
    expect(manifest).toContain("Server system_identifier: 7712664826320961574");
    for (const table of [
      "companies",
      "universe_members",
      "sec_facts",
      "sec_fetch_state",
      "price_daily",
      "corporate_actions",
      "analysis_snapshots",
      "positions",
    ]) {
      expect(manifest).toContain(`${table}: 9`);
    }
    expect(manifest).toMatch(/^[0-9a-f]{64} {2}.*\.dump$/m);
  });

  it("accepts a server identity the shell prints with a Windows line ending", () => {
    // The stub prints "111\\r\\n" for the dump target; the app side prints "111\\n". They are the same server.
    expect(backup().status).toBe(0);
  });

  it("asks the dump target for its identity before it dumps anything", () => {
    const run = backup();
    const identityCall = run.calls.findIndex((call) => call.includes("system_identifier"));
    const dumpCall = run.calls.findIndex((call) => call.includes("pg_dump"));
    expect(identityCall).toBeGreaterThanOrEqual(0);
    expect(identityCall).toBeLessThan(dumpCall);
  });
});

describe("backup-db.sh: refusing to back up the wrong database", () => {
  it("stops, names both servers, and writes no file when the identities differ", () => {
    const run = backup({ STUB_DUMP_SERVER_ID: "7711088976568406054", STUB_APP_SERVER_ID: "7712664826320961574" });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("7711088976568406054");
    expect(run.stderr).toContain("7712664826320961574");
    expect(run.stderr).toMatch(/not the app database/);
    expect(filesIn(backupDirectory)).toEqual([]);
    expect(run.calls.some((call) => call.includes("pg_dump"))).toBe(false);
  });

  it("stops when the dump target gives no identity at all", () => {
    const run = backup({ STUB_DUMP_SERVER_ID: "" });
    expect(run.status).toBe(1);
    expect(filesIn(backupDirectory)).toEqual([]);
  });

  it("stops when neither side gives an identity: two empty answers must not count as a match", () => {
    const run = backup({ STUB_DUMP_SERVER_ID: "", STUB_APP_SERVER_ID: "" });
    expect(run.status).toBe(1);
    expect(filesIn(backupDirectory)).toEqual([]);
  });

  it("matches identities that differ only by spaces around them", () => {
    expect(backup({ STUB_DUMP_SERVER_ID: " 111 ", STUB_APP_SERVER_ID: "  111" }).status).toBe(0);
  });

  it("refuses identities that are different numbers", () => {
    expect(backup({ STUB_DUMP_SERVER_ID: "112", STUB_APP_SERVER_ID: "111" }).status).toBe(1);
  });

  it("says no backup was made when the dump target's identity query fails (issue 46)", () => {
    const run = backup({ STUB_DUMP_ID_STATUS: "2" });
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/dump target's identity/);
    expect(run.stderr).toMatch(/No backup was made/);
    expect(run.calls.some((call) => call.includes("pg_dump"))).toBe(false);
    expect(filesIn(backupDirectory)).toEqual([]);
  });

  it("stops when the app's own identity cannot be read", () => {
    const run = backup({ STUB_APP_ID_FAIL: "1" });
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/app database identity/);
    expect(filesIn(backupDirectory)).toEqual([]);
  });
});

describe("backup-db.sh: refusing to back up an empty database (issue 45)", () => {
  // Two stale engines give matching identities, so only the contents can show the copy is empty.
  it.each(["companies", "price_daily"])("stops and writes no file when %s has 0 rows", (table) => {
    const run = backup({ [`STUB_COUNT_${table}`]: "0" });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(table);
    expect(run.stderr).toMatch(/0 rows|empty/i);
    expect(filesIn(backupDirectory)).toEqual([]);
    expect(run.calls.some((call) => call.includes("pg_dump"))).toBe(false);
  });

  it("stops when a row count is not a number", () => {
    const run = backup({ STUB_COUNT_companies: "" });
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/could not be counted: ''/); // the 0-row message has no "could not be counted"
    expect(run.calls.some((call) => call.includes("pg_dump"))).toBe(false);
    expect(filesIn(backupDirectory)).toEqual([]);
  });

  it("says no backup was made when the count query itself fails", () => {
    const run = backup({ STUB_COUNT_STATUS: "2" });
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/Could not count rows in companies/);
    expect(run.stderr).toMatch(/No backup was made/);
    expect(run.calls.some((call) => call.includes("pg_dump"))).toBe(false);
    expect(filesIn(backupDirectory)).toEqual([]);
  });

  it.each(["companies", "price_daily"])("checks %s without counting every row (issue 47)", (table) => {
    const run = backup();
    // The emptiness check runs before the dump; the manifest's full count runs after it.
    const dumpCall = run.calls.findIndex((call) => call.includes("pg_dump"));
    expect(dumpCall).toBeGreaterThan(-1);
    const checks = run.calls.slice(0, dumpCall).filter((call) => call.includes(`from ${table}`));
    expect(checks).toHaveLength(1);
    expect(checks[0]).toContain("limit 1");
  });

  it("still backs up when only other tables are empty (positions starts empty)", () => {
    expect(backup({ STUB_COUNT_positions: "0", STUB_COUNT_analysis_snapshots: "0" }).status).toBe(0);
  });
});

describe("backup-db.sh: other failures leave no false backup", () => {
  it("stops when the database is not ready", () => {
    const run = backup({ STUB_DB_READY_STATUS: "1" });
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/not ready/);
    expect(filesIn(backupDirectory)).toEqual([]);
  });

  it("rejects an empty dump, and removes the temporary file", () => {
    const run = backup({ STUB_DUMP_EMPTY: "1" });
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/empty/);
    expect(filesIn(backupDirectory)).toEqual([]);
  });

  it("rejects a dump that pg_restore cannot read, and keeps no dump", () => {
    const run = backup({ STUB_RESTORE_STATUS: "1" });
    expect(run.status).toBe(1);
    expect(run.stderr).toMatch(/readability/);
    expect(filesIn(backupDirectory)).toEqual([]);
  });

  it("fails and keeps no finished dump when pg_dump itself fails", () => {
    const run = backup({ STUB_DUMP_STATUS: "3" });
    expect(run.status).not.toBe(0);
    expect(dumpsIn(backupDirectory)).toEqual([]);
    expect(filesIn(backupDirectory).filter((name) => name.endsWith("-manifest.txt"))).toEqual([]);
  });

  it("refuses a Windows drive that is not mounted, and creates nothing there", () => {
    const mounts = readFileSync("/proc/mounts", "utf8");
    const freeLetter = "abcdefghijklmnopqrstuvwxyz".split("").reverse().find((letter) => !mounts.includes(` /mnt/${letter} `));
    expect(freeLetter).toBeDefined();
    const drive = `/mnt/${freeLetter}`;
    const run = runScript(SCRIPT, { workDirectory, env: { BACKUP_DIR: `${drive}/InvestmentAppDbBackups` } });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain(`${drive} is not mounted`);
    expect(existsSync(`${drive}/InvestmentAppDbBackups`)).toBe(false);
    expect(run.calls).toEqual([]);
  });
});

describe("backup-db.sh: retention", () => {
  const touchOld = (name: string, daysOld: number) => {
    mkdirSync(backupDirectory, { recursive: true });
    const path = join(backupDirectory, name);
    writeFileSync(path, "old");
    const when = new Date(Date.now() - daysOld * 86_400_000);
    utimesSync(path, when, when);
  };

  it("deletes daily files older than 14 days, keeps newer ones and files made on the 1st", () => {
    touchOld("investment-20260815-010101.dump", 20);
    touchOld("investment-20260815-010101-manifest.txt", 20);
    touchOld("investment-20260801-010101.dump", 20);
    touchOld("investment-20260801-010101-manifest.txt", 20);
    touchOld("investment-20261120-010101.dump", 13);
    const run = backup();
    expect(run.status).toBe(0);
    const names = filesIn(backupDirectory);
    expect(names).not.toContain("investment-20260815-010101.dump");
    expect(names).not.toContain("investment-20260815-010101-manifest.txt");
    expect(names).toContain("investment-20260801-010101.dump");
    expect(names).toContain("investment-20260801-010101-manifest.txt");
    expect(names).toContain("investment-20261120-010101.dump");
  });

  it("uses KEEP_DAYS", () => {
    touchOld("investment-20261120-010101.dump", 5);
    backup({ KEEP_DAYS: "3" });
    expect(filesIn(backupDirectory)).not.toContain("investment-20261120-010101.dump");
  });

  it("never deletes the backup it has just made, and leaves other files alone", () => {
    touchOld("notes-from-me.txt", 400);
    backup({ KEEP_DAYS: "0" });
    expect(filesIn(backupDirectory)).toContain("notes-from-me.txt");
    expect(dumpsIn(backupDirectory)).toHaveLength(1);
  });

  it("does not delete anything when the backup fails before the end", () => {
    touchOld("investment-20260815-010101.dump", 20);
    backup({ STUB_DUMP_EMPTY: "1" });
    expect(filesIn(backupDirectory)).toContain("investment-20260815-010101.dump");
  });

  it("does not delete anything when the identity check refuses", () => {
    touchOld("investment-20260815-010101.dump", 20);
    backup({ STUB_DUMP_SERVER_ID: "1", STUB_APP_SERVER_ID: "2" });
    expect(filesIn(backupDirectory)).toContain("investment-20260815-010101.dump");
  });
});
