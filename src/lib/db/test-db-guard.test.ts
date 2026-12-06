import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertSafeTestDatabaseUrl,
  DEFAULT_TEST_DATABASE_URL,
  PRODUCTION_PORT,
} from "./test-db-guard";

const PRODUCTION = "postgres://app:localdev@localhost:5432/investment";

describe("assertSafeTestDatabaseUrl", () => {
  it("accepts the default test database", () => {
    expect(() =>
      assertSafeTestDatabaseUrl(DEFAULT_TEST_DATABASE_URL, PRODUCTION),
    ).not.toThrow();
  });

  it("the default test database is not the production database", () => {
    expect(DEFAULT_TEST_DATABASE_URL).not.toBe(PRODUCTION);
    expect(new URL(DEFAULT_TEST_DATABASE_URL).port).not.toBe("5432");
  });

  it("refuses the production URL itself", () => {
    expect(() => assertSafeTestDatabaseUrl(PRODUCTION, PRODUCTION)).toThrow(
      /production/i,
    );
  });

  it("refuses a database whose name does not end in _test, even on another port", () => {
    expect(() =>
      assertSafeTestDatabaseUrl(
        "postgres://app:localdev@localhost:5433/investment",
        PRODUCTION,
      ),
    ).toThrow(/_test/);
  });

  it("refuses a _test database on the production port: a name alone is not enough", () => {
    expect(() =>
      assertSafeTestDatabaseUrl(
        "postgres://app:localdev@localhost:5432/investment_test",
        PRODUCTION,
      ),
    ).toThrow(/production/i);
  });

  // Issue 43: DATABASE_URL is usually not in the shell, so the comparison above has nothing to read.
  it("refuses port 5432 even when no production URL is given", () => {
    expect(() =>
      assertSafeTestDatabaseUrl("postgres://app:localdev@localhost:5432/investment_test", undefined),
    ).toThrow(/production/i);
  });

  it("refuses an implicit port, which is 5432", () => {
    expect(() =>
      assertSafeTestDatabaseUrl("postgres://app:localdev@localhost/investment_test", undefined),
    ).toThrow(/production/i);
  });

  it.each([
    ["localhost", "127.0.0.1"],
    ["127.0.0.1", "localhost"],
    ["[::1]", "localhost"],
    ["localhost", "[::1]"],
  ])("treats test host %s and production host %s as the same server", (testHost, productionHost) => {
    expect(() =>
      assertSafeTestDatabaseUrl(
        `postgres://app:localdev@${testHost}:5434/investment_test`,
        `postgres://app:x@${productionHost}:5434/investment`,
      ),
    ).toThrow(/production/i);
  });

  it("still accepts a different port on the same machine", () => {
    expect(() =>
      assertSafeTestDatabaseUrl(
        "postgres://app:localdev@127.0.0.1:5433/investment_test",
        "postgres://app:x@localhost:5434/investment",
      ),
    ).not.toThrow();
  });

  it("refuses a remote host", () => {
    expect(() =>
      assertSafeTestDatabaseUrl(
        "postgres://app:secret@db.example.com:5433/investment_test",
        PRODUCTION,
      ),
    ).toThrow(/local/i);
  });

  it.each(["localhost", "127.0.0.1", "[::1]"])("accepts host %s", (host) => {
    expect(() =>
      assertSafeTestDatabaseUrl(
        `postgres://app:localdev@${host}:5433/investment_test`,
        PRODUCTION,
      ),
    ).not.toThrow();
  });

  it("refuses text that is not a URL", () => {
    expect(() => assertSafeTestDatabaseUrl("not a url", PRODUCTION)).toThrow(
      /not a valid/i,
    );
  });

  it("works when no production URL is configured, and still checks the name and host", () => {
    expect(() =>
      assertSafeTestDatabaseUrl(DEFAULT_TEST_DATABASE_URL, undefined),
    ).not.toThrow();
    expect(() =>
      assertSafeTestDatabaseUrl(
        "postgres://app:localdev@localhost:5433/investment",
        undefined,
      ),
    ).toThrow(/_test/);
  });

  // pg-connection-string lets ?host= and ?port= override the host and port in the URL, so a query
  // string can point the connection somewhere the checks above never looked.
  it.each([
    "?port=5432",
    "?host=db.example.com",
    "?hostaddr=10.0.0.5",
    "?sslmode=disable",
    "?application_name=tests",
  ])("refuses a URL with the query string %s", (query) => {
    expect(() =>
      assertSafeTestDatabaseUrl(`postgres://app:localdev@localhost:5433/investment_test${query}`, undefined),
    ).toThrow(/query/i);
  });

  it("refuses the host override even when the rest of the URL is the safe default", () => {
    expect(() =>
      assertSafeTestDatabaseUrl(`${DEFAULT_TEST_DATABASE_URL}?host=prod.internal`, "postgres://app:x@prod.internal:5432/investment"),
    ).toThrow(/query/i);
  });

  it("accepts a URL with an empty query marker, which pg reads as no parameters", () => {
    expect(() => assertSafeTestDatabaseUrl(`${DEFAULT_TEST_DATABASE_URL}?`, undefined)).not.toThrow();
  });

  it("does not put the password in the query-string error either", () => {
    let message: string | undefined;
    try {
      assertSafeTestDatabaseUrl("postgres://app:s3cret-pw@localhost:5433/investment_test?port=5432", undefined);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/query/i); // it must have refused, or the checks below prove nothing
    expect(message).not.toContain("s3cret-pw");
    expect(message).not.toContain("5432");
  });

  it("never puts the password in an error message", () => {
    try {
      assertSafeTestDatabaseUrl(
        "postgres://app:hunter2@db.example.com:5433/investment",
        PRODUCTION,
      );
      expect.unreachable("should have thrown");
    } catch (error) {
      expect(String(error)).not.toContain("hunter2");
    }
  });
});

describe("PRODUCTION_PORT", () => {
  // The guard hardcodes the production port. If docker-compose.yml moves it, the guard would go stale silently.
  it("is the host port the db service publishes in docker-compose.yml", () => {
    const compose = readFileSync(resolve(__dirname, "../../../docker-compose.yml"), "utf8");
    const dbService = compose.split(/^ {2}db-test:/m)[0]!;
    expect(dbService).toContain(`"${PRODUCTION_PORT}:5432"`);
  });
});
