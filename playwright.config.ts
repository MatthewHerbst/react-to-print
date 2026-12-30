import { defineConfig, devices } from "@playwright/test";

/**
 * Reads a port from an environment variable, or uses `defaultPort` when it is unset. Override the
 * ports to run more than one copy of the suite at once (for example from two git worktrees).
 * Otherwise, outside CI, the second run reuses the first run's servers and tests the other
 * checkout's code.
 */
function portFromEnv(name: string, defaultPort: number): number {
    const value = process.env[name];
    if (value === undefined || value === "") {
        return defaultPort;
    }

    const port = Number(value);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error(`${name} must be a port number from 1 to 65535, got "${value}"`);
    }
    return port;
}

// A minimal fixture app (e2e/fixture) and the full examples app (examples/, also served by
// `npm start`) each run on their own port so both suites can run in parallel.
const FIXTURE_PORT = portFromEnv("E2E_FIXTURE_PORT", 5174);
const EXAMPLES_PORT = portFromEnv("E2E_EXAMPLES_PORT", 5175);

if (FIXTURE_PORT === EXAMPLES_PORT) {
    throw new Error(`E2E_FIXTURE_PORT and E2E_EXAMPLES_PORT must differ, both are ${FIXTURE_PORT}`);
}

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
