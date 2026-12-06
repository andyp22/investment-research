/**
 * Safety guard for integration tests. Pure: no database, no environment.
 * Integration tests wipe tables, so they must never reach the real database.
 * The URL must pass four checks: no query string, a local host, a database name ending in `_test`,
 * and not the same server and port as the production URL.
 *
 * Why no query string: pg-connection-string copies every query parameter into the connection config, and
 * `?host=` and `?port=` override the host and port in the URL itself. The checks below read the URL's own
 * host and port, so a query string could send the connection somewhere they never looked.
 */

/** The `db-test` service in docker-compose.yml. Port 5433, so it never collides with 5432. */
export const DEFAULT_TEST_DATABASE_URL =
  "postgres://app:localdev@localhost:5433/investment_test";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function portOf(url: URL): string {
  return url.port === "" ? "5432" : url.port;
}

function databaseOf(url: URL): string {
  return decodeURIComponent(url.pathname.replace(/^\//, ""));
}

/** Throws when the URL is not safe to wipe. Error text never includes the URL, so no password leaks. */
export function assertSafeTestDatabaseUrl(
  testUrl: string,
  productionUrl: string | undefined,
): void {
  let parsedTest: URL;
  try {
    parsedTest = new URL(testUrl);
  } catch {
    throw new Error("The test database URL is not a valid URL.");
  }

  if (parsedTest.search !== "") {
    throw new Error(
      "Refusing to use a query string in the test database URL: it can override the host and port that were checked.",
    );
  }

  if (!LOCAL_HOSTS.has(parsedTest.hostname)) {
    throw new Error(
      `Refusing to use host "${parsedTest.hostname}" for tests. Only a local database is allowed.`,
    );
  }

  if (productionUrl !== undefined && productionUrl !== "") {
    let parsedProduction: URL | null = null;
    try {
      parsedProduction = new URL(productionUrl);
    } catch {
      // An unreadable production URL cannot match. The other checks still apply.
    }
    if (
      parsedProduction !== null &&
      parsedProduction.hostname === parsedTest.hostname &&
      portOf(parsedProduction) === portOf(parsedTest)
    ) {
      throw new Error(
        "Refusing to run: the test database is on the same server and port as the production database.",
      );
    }
  }

  if (!databaseOf(parsedTest).endsWith("_test")) {
    throw new Error(
      `Refusing to run: the test database name must end in _test, got "${databaseOf(parsedTest)}".`,
    );
  }
}
