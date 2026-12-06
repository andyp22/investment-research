import { configDefaults, defineConfig } from "vitest/config";

// Default run: unit tests only. Integration tests need Docker, see vitest.integration.config.mts.
export default defineConfig({
  test: {
    exclude: [...configDefaults.exclude, "**/*.integration.test.ts"],
  },
});
