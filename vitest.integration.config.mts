import { defineConfig } from "vitest/config";
import {
  assertSafeTestDatabaseUrl,
  DEFAULT_TEST_DATABASE_URL,
} from "./src/lib/db/test-db-guard";

// Integration tests run against the throwaway database (docker-compose service `db-test`).
// Files share one database, so they run one at a time.
//
// The guard runs here, while the shell's real DATABASE_URL (if any) is still visible. Then
// DATABASE_URL is replaced by the test URL for the test workers, so modules that import
// `src/lib/db` (asof-db, snapshot-db, price-store, ...) talk to the test database unchanged.
const testUrl = process.env.TEST_DATABASE_URL ?? DEFAULT_TEST_DATABASE_URL;
assertSafeTestDatabaseUrl(testUrl, process.env.DATABASE_URL);

export default defineConfig({
  test: {
    include: ["**/*.integration.test.ts"],
    exclude: ["**/node_modules/**"],
    fileParallelism: false,
    testTimeout: 20_000,
    env: { DATABASE_URL: testUrl, TEST_DATABASE_URL: testUrl },
  },
});
