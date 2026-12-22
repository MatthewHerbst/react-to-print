import { resolve } from "path";
import { defineConfig, mergeConfig } from "vite";

import examplesConfig from "../vite.config.dev.mts";

// Serves the examples app (`npm start`) for Playwright, with test-only server settings.
export default mergeConfig(examplesConfig, defineConfig({
    // Its own dependency cache: the fixture server runs at the same time, and a shared cache lets
    // each server replace the other's optimized dependencies mid-run
    cacheDir: resolve(import.meta.dirname, "../node_modules/.vite-e2e-examples"),
    server: {
        // Tests assert on console output themselves; don't echo it into the test log
        forwardConsole: false,
    },
}));
