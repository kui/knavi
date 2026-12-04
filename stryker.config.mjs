// @ts-check
import process from "node:process";

/* WHY: the whole unit test run repeats for every mutant, and the protocol
   test at its default run count is most of its time. */
process.env.KNAVI_PROTOCOL_RUNS ??= "300";

/** @type {import("@stryker-mutator/api/core").PartialStrykerOptions} */
export default {
  mutate: ["src/lib/**/*.ts", "src/background/**/*.ts", "!src/**/*.d.ts"],
  testRunner: "command",
  commandRunner: { command: "npm run test" },
  coverageAnalysis: "off",
  /* WHY: each test run already spreads its files over the cores, so more
     workers push runs past the timeout, and a timeout counts as detected. */
  concurrency: "25%",
  timeoutMS: 15_000,
  timeoutFactor: 2,
  ignorePatterns: [
    "/.claude",
    "/build",
    "/prod-build",
    "/.tsbuild",
    "/playwright-report",
    "/test-results",
    "/reports",
    "*.zip",
  ],
  reporters: ["clear-text", "progress", "html", "json"],
  /* WHY: eslint does not skip the sandbox, so one left behind by a failed run
     would break `npm run lint`. */
  cleanTempDir: "always",
};
