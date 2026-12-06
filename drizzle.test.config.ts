import { defineConfig } from "drizzle-kit";
import {
  assertSafeTestDatabaseUrl,
  DEFAULT_TEST_DATABASE_URL,
} from "./src/lib/db/test-db-guard";

// Pushes the schema to the throwaway test database only. It never reads .env.local.
const testUrl = process.env.TEST_DATABASE_URL ?? DEFAULT_TEST_DATABASE_URL;
assertSafeTestDatabaseUrl(testUrl, process.env.DATABASE_URL);

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/lib/db/schema.ts",
  dbCredentials: { url: testUrl },
});
