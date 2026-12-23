import { defineConfig, devices } from "@playwright/test";

// A minimal fixture app (e2e/fixture) and the full examples app (examples/, also served by
// `npm start`) each run on their own port so both suites can run in parallel.
const FIXTURE_PORT = 5174;
const EXAMPLES_PORT = 5175;

const BROWSERS = [
    { name: "chromium", device: "Desktop Chrome" },
    { name: "firefox", device: "Desktop Firefox" },
    { name: "webkit", device: "Desktop Safari" },
] as const;

export default defineConfig({
    testDir: "./e2e",
    fullyParallel: true,
    forbidOnly: !!process.env.CI,
    // Retry in CI to capture a trace, but still fail the run: a flaky test is a broken test
    retries: process.env.CI ? 1 : 0,
    failOnFlakyTests: !!process.env.CI,
    reporter: process.env.CI ? "github" : "list",
    use: {
        trace: "on-first-retry",
    },
    // Every suite runs in each engine: Chromium, Firefox, and WebKit (the engine behind Safari)
    projects: BROWSERS.flatMap(({ name: browser, device }) => [
        {
            name: `fixture-${browser}`,
            testMatch: "print.spec.ts",
            use: { ...devices[device], baseURL: `http://localhost:${FIXTURE_PORT}` },
        },
        {
            name: `examples-${browser}`,
            testMatch: "examples/**/*.spec.ts",
            use: { ...devices[device], baseURL: `http://localhost:${EXAMPLES_PORT}` },
        },
    ]),
    webServer: [
        {
            command: `vite -c e2e/vite.config.mts --port ${FIXTURE_PORT} --strictPort`,
            url: `http://localhost:${FIXTURE_PORT}`,
            reuseExistingServer: !process.env.CI,
            timeout: 120_000,
        },
        {
            command: `vite -c e2e/vite.examples.config.mts --port ${EXAMPLES_PORT} --strictPort`,
            url: `http://localhost:${EXAMPLES_PORT}`,
            reuseExistingServer: !process.env.CI,
            timeout: 120_000,
        },
    ],
});
