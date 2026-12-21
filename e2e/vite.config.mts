import react from "@vitejs/plugin-react";
import { resolve } from "path";
import { defineConfig } from "vite";

// Serves the e2e fixture app (which imports react-to-print from source) for Playwright.
export default defineConfig({
    plugins: [react()],
    root: resolve(import.meta.dirname, "fixture"),
    // Its own dependency cache: the examples server runs at the same time, and a shared cache
    // lets each server replace the other's optimized dependencies mid-run
    cacheDir: resolve(import.meta.dirname, "../node_modules/.vite-e2e-fixture"),
    server: {
        port: 5174,
        // Tests assert on console output themselves; don't echo it into the test log
        forwardConsole: false,
    },
});
