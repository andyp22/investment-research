import { describe, expect, it } from "vitest";
import {
  assertSafeTestDatabaseUrl,
  DEFAULT_TEST_DATABASE_URL,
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
