import { existsSync } from "node:fs";
import { defineConfig } from "vitest/config";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) console.warn("TEST_DATABASE_URL is not set: skipping the service tests in src/server.");

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    projects: [
      { extends: true, test: { name: "unit", include: ["src/domain/**/*.test.ts", "src/lib/**/*.test.ts"] } },
      ...(testDatabaseUrl
        ? [
            {
              extends: true,
              test: {
                name: "services",
                include: ["src/server/**/*.test.ts"],
                // The services read DATABASE_URL; point it at the test database. No real sandbox keys.
                env: { DATABASE_URL: testDatabaseUrl, STRIPE_SECRET_KEY: "", MAILTRAP_API_TOKEN: "", OPENROUTER_API_KEY: "" },
                globalSetup: ["src/server/test/globalSetup.ts"],
                setupFiles: ["src/server/test/setup.ts"],
                fileParallelism: false, // one database, truncated between tests
                // Each test and its beforeEach make dozens of round trips to Neon (slow from far away).
                testTimeout: 30_000,
                hookTimeout: 60_000, // a beforeEach that issues, endorses and pays a policy
              },
            },
          ]
        : []),
    ],
  },
});
