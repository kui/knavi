import { defineConfig } from "@playwright/test";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const isCI = Boolean(process.env.CI);
const rawPort = process.env.KNAVI_E2E_PORT ?? "";
const port = rawPort === "" ? 8787 : Number(rawPort);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error(`KNAVI_E2E_PORT is not a port number: ${rawPort}`);
}

export default defineConfig({
  fullyParallel: false,
  timeout: 30_000,
  // WHY: retries let the rest of a CI run finish, and failOnFlakyTests still fails the run when a test passed only on a retry, so a race is not hidden.
  retries: isCI ? 2 : 0,
  failOnFlakyTests: isCI,
  use: {
    baseURL: `http://127.0.0.1:${port}/tests/`,
    // WHY: extension tests require a persistent context, set up in test/e2e/fixtures.ts.
  },
  projects: [
    {
      name: "browser-unit",
      testDir: path.join(__dirname, "test/browser"),
      use: {
        // WHY: the new headless mode, which the extension tests run in too.
        channel: "chromium",
      },
    },
    {
      name: "chromium-extension",
      testDir: path.join(__dirname, "test/e2e"),
      use: {
        // WHY: channel / headless config is handled in fixtures.ts launchPersistentContext.
      },
    },
  ],
  webServer: {
    command: `npx http-server docs -p ${port} -c-1 -d=false`,
    url: `http://127.0.0.1:${port}/`,
    // WHY: a server already on the port is usually another worktree's E2E run, which serves that worktree's docs/ and stops mid-run.
    reuseExistingServer: false,
  },
  reporter: [["list"], ["html", { open: "never" }]],
});
