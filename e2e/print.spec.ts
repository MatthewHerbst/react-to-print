import { expect, test } from "@playwright/test";

import {
    collectConsole,
    consoleErrors,
    installPrintCapture,
    printCount,
    topLevelPrintCalls,
    waitForPrints,
    type PrintCapture,
} from "./printCapture";

/**
 * Real-browser smoke tests for the core print flow, against a minimal app rendered in React
 * StrictMode. Assertions use the snapshot recorded when the library calls the print iframe's
 * `print()`, so they never race the iframe's removal afterwards.
 */

let consoleOutput: ReturnType<typeof collectConsole>;
let capture: PrintCapture;

test.beforeEach(async ({ page }) => {
    consoleOutput = collectConsole(page);
    capture = await installPrintCapture(page, {
        holdImages: false,
        styleSelectors: ["#printable", "#adopted-document"],
    });

    await page.goto("/");
    await expect(page.locator("#printable")).toContainText("Printable heading");
    // The shadow root is attached in an effect; wait for it so the clone sees it
    await expect(page.locator(".shadow-content")).toBeAttached();
});

test.afterEach(async ({ page }) => {
    expect(await topLevelPrintCalls(page)).toBe(0);
    expect(consoleOutput.pageErrors).toEqual([]);
    await capture.dispose();
});

test("prints the cloned content", async ({ page }) => {
    await capture.clickPrint(page.locator("#print-button"));

    const [snapshot] = await waitForPrints(page, 1);
    expect(snapshot.bodyText).toContain("Printable heading");
    expect(snapshot.bodyText).toContain("Some printable content");
});

test("prints a Text node returned by the content callback", async ({ page }) => {
    await capture.clickPrint(page.locator("#print-text-button"));

    const [snapshot] = await waitForPrints(page, 1);
    expect(snapshot.bodyText).toBe("Printable text node");
});

test("prints the painting of a <canvas> that is the content's root node", async ({ page }) => {
    await capture.clickPrint(page.locator("#print-canvas-root-button"));

    const [snapshot] = await waitForPrints(page, 1);
    // `cloneNode` does not copy a canvas's painting, so it must be redrawn into the print iframe
    expect(snapshot.canvasPixels).toEqual([[200, 0, 0, 255]]);
});

test("prints the selected option of a <select> that is the content's root node", async ({ page }) => {
    await page.locator("#root-select").selectOption("third");
    await capture.clickPrint(page.locator("#print-select-root-button"));

    const [snapshot] = await waitForPrints(page, 1);
    // `cloneNode` does not copy the selection, so it must be copied into the print iframe
    expect(snapshot.form.select).toBe("third");
});

test("with copyShadowRoots, copies the shadow root of a shadow host that is the content's root node", async ({ page }) => {
    await capture.clickPrint(page.locator("#print-shadow-host-root-button"));

    const [snapshot] = await waitForPrints(page, 1);
    expect(snapshot.shadowRootTexts).toEqual(["Shadow content"]);
    expect(snapshot.shadowContentStyles).toEqual([expect.objectContaining({ color: "rgb(70, 80, 90)" })]);
});

test("copies global <style> rules into the print iframe", async ({ page }) => {
    await capture.clickPrint(page.locator("#print-button"));

    const [snapshot] = await waitForPrints(page, 1);
    // `.printable { color: rgb(10, 20, 30) }` is a global style that must be copied
    expect(snapshot.styles["#printable"]?.color).toBe("rgb(10, 20, 30)");
});

test("copies document and shadow root adoptedStyleSheets into the print iframe", async ({ page }) => {
    await capture.clickPrint(page.locator("#print-button"));

    const [snapshot] = await waitForPrints(page, 1);
    // `document.adoptedStyleSheets` are rebuilt in the iframe document
    expect(snapshot.styles["#adopted-document"]?.color).toBe("rgb(40, 50, 60)");
    // With `copyShadowRoots`, each shadow root's adopted sheets are rebuilt too
    expect(snapshot.shadowRootTexts).toEqual(["Shadow content"]);
    expect(snapshot.shadowContentStyles).toEqual([expect.objectContaining({ color: "rgb(70, 80, 90)" })]);
});

test("with ignoreGlobalStyles, skips document adoptedStyleSheets but not shadow root ones", async ({ page }) => {
    await page.goto("/?ignoreGlobalStyles");
    await expect(page.locator(".shadow-content")).toBeAttached();
    await capture.clickPrint(page.locator("#print-button"));

    const [snapshot] = await waitForPrints(page, 1);
    // Global <style>s and `document.adoptedStyleSheets` are not copied
    expect(snapshot.styles["#printable"]?.color).toBe("rgb(0, 0, 0)");
    expect(snapshot.styles["#adopted-document"]?.color).toBe("rgb(0, 0, 0)");
    // Shadow roots' adopted sheets are component-scoped, so `copyShadowRoots` still rebuilds them
    expect(snapshot.shadowRootTexts).toEqual(["Shadow content"]);
    expect(snapshot.shadowContentStyles).toEqual([expect.objectContaining({ color: "rgb(70, 80, 90)" })]);
});

test("calls print() once, then onAfterPrint, then removes the iframe", async ({ page }) => {
    await capture.clickPrint(page.locator("#print-button"));

    const [snapshot] = await waitForPrints(page, 1);
    await expect(page.locator("#after-print-count")).toHaveAttribute("data-count", "1");
    const afterPrintAt = await page.evaluate(() => (window as Window & { __afterPrintAt?: number }).__afterPrintAt);
    expect(afterPrintAt).toBeGreaterThanOrEqual(snapshot.printedAt);

    // The print iframe is removed after printing by default
    await expect(page.locator("#printWindow")).toHaveCount(0);
    // Exactly one print, even under StrictMode (none can follow once the iframe is gone)
    expect(await printCount(page)).toBe(1);
});

test("applies a bodyClass containing irregular whitespace and still prints", async ({ page }) => {
    await capture.clickPrint(page.locator("#print-body-class-button"));

    const [snapshot] = await waitForPrints(page, 1);
    expect(snapshot.bodyClasses).toEqual(["print-body", "print-fixture", "is-printing"]);
    expect(snapshot.bodyText).toContain("Printable heading");
});

test("applies the documentTitle during printing and restores it afterwards", async ({ page }) => {
    const originalTitle = await page.title();
    await capture.clickPrint(page.locator("#print-button"));

    const [snapshot] = await waitForPrints(page, 1);
    expect(snapshot.ownerTitle).toBe("e2e-document-title");
    expect(snapshot.frameTitle).toBe("e2e-document-title");
    await expect(page.locator("#printWindow")).toHaveCount(0);
    expect(await page.title()).toBe(originalTitle);
});

// Fonts are served locally here, so a font that never settles fails in seconds, with a reason
const FONT_PRINT_TIMEOUT_MS = 5_000;
const FONT_HANG_MESSAGE = "print() was never called: a `fonts` entry never finished loading";

test("prints with a `fonts` entry the printed content does not use, with that font loaded", async ({ page }) => {
    await capture.clickPrint(page.locator("#print-unused-font-button"));

    const [snapshot] = await waitForPrints(page, 1, { timeout: FONT_PRINT_TIMEOUT_MS, message: FONT_HANG_MESSAGE });
    expect(snapshot.bodyText).toContain("Printable heading");
    expect(snapshot.fonts).toEqual([expect.objectContaining({ family: "E2E Unused Font", status: "loaded" })]);
    expect(consoleOutput.messages.filter((msg) => msg.type === "error")).toEqual([]);
});

test("still prints, and logs an error, when a `fonts` entry fails to load", async ({ page }) => {
    await page.route("https://fonts.e2e.test/missing.woff2", (route) => route.fulfill({ status: 404 }));
    await capture.clickPrint(page.locator("#print-missing-font-button"));

    const [snapshot] = await waitForPrints(page, 1, { timeout: FONT_PRINT_TIMEOUT_MS, message: FONT_HANG_MESSAGE });
    expect(snapshot.bodyText).toContain("Printable heading");
    expect(snapshot.fonts).toEqual([expect.objectContaining({ family: "E2E Missing Font", status: "error" })]);
    // Read the page's own record of `console.error` calls: Playwright's `msg.text()` formats the
    // library's array messages differently in each browser
    expect(await consoleErrors(page)).toContainEqual(expect.stringContaining("unable to load a resource"));
});

// The video is served locally, so one that is never waited for, or never settles, shows in seconds
const VIDEO_PRINT_TIMEOUT_MS = 10_000;
const VIDEO_HANG_MESSAGE = "print() was never called: a video never finished loading";
// Longer than the default `printDelay`, so a print that does not wait for the video prints it unloaded
const VIDEO_DELAY_MS = 1_500;

test.describe("a video whose sources are <source> children", () => {
    test.beforeEach(async ({ page }) => {
        await page.route("**/missing-*.webm", (route) => route.fulfill({ status: 404 }));
    });

    test("waits for the first <source> that loads", async ({ page }) => {
        await page.route("**/video.webm", async (route) => {
            await new Promise((resolve) => setTimeout(resolve, VIDEO_DELAY_MS));
            await route.continue();
        });
        await capture.clickPrint(page.locator("#print-video-sources-button"));

        const [snapshot] = await waitForPrints(page, 1, { timeout: VIDEO_PRINT_TIMEOUT_MS, message: VIDEO_HANG_MESSAGE });
        expect(snapshot.videoReadyStates).toEqual([expect.any(Number)]);
        expect(snapshot.videoReadyStates[0]).toBeGreaterThanOrEqual(2);
        expect(await consoleErrors(page)).toEqual([]);
    });

    test("still prints, and logs an error, when every <source> fails", async ({ page }) => {
        await capture.clickPrint(page.locator("#print-video-missing-sources-button"));

        await waitForPrints(page, 1, { timeout: VIDEO_PRINT_TIMEOUT_MS, message: VIDEO_HANG_MESSAGE });
        expect(await consoleErrors(page)).toEqual([
            expect.stringContaining("none of its `<source>` children could be loaded"),
        ]);
    });

    test("still prints, and logs an error, when every <source> fails before the print iframe loads", async ({ page }) => {
        await capture.clickPrint(page.locator("#print-video-unsupported-sources-button"));

        await waitForPrints(page, 1, { timeout: VIDEO_PRINT_TIMEOUT_MS, message: VIDEO_HANG_MESSAGE });
        expect(await consoleErrors(page)).toEqual([
            expect.stringContaining("none of its `<source>` children could be loaded"),
        ]);
    });

    test("waits for the last <source> to fail before printing", async ({ page }) => {
        let lastSourceFailedAt: number | undefined;
        await page.route("**/missing-2.webm", async (route) => {
            await new Promise((resolve) => setTimeout(resolve, VIDEO_DELAY_MS));
            lastSourceFailedAt = await page.evaluate(() => performance.now());
            await route.fulfill({ status: 404 });
        });
        await capture.clickPrint(page.locator("#print-video-missing-sources-button"));

        const [snapshot] = await waitForPrints(page, 1, { timeout: VIDEO_PRINT_TIMEOUT_MS, message: VIDEO_HANG_MESSAGE });
        expect(lastSourceFailedAt).toBeDefined();
        expect(snapshot.printedAt).toBeGreaterThan(lastSourceFailedAt!);
        expect(await consoleErrors(page)).toEqual([
            expect.stringContaining("none of its `<source>` children could be loaded"),
        ]);
    });
});
