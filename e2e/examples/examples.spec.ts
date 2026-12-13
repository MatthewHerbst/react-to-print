import { expect, test, type Page } from "@playwright/test";

import {
    collectConsole,
    installPrintCapture,
    topLevelPrintCalls,
    waitForPrints,
    type ComputedStyleSubset,
    type PrintSnapshot,
} from "./printCapture";

/**
 * Drives every tab of the examples app (`npm start`) in a real browser and asserts on exactly what
 * the print iframe contains at the moment `print()` is called.
 */

const ORIGINAL_TITLE = "ReactToPrint Examples";
const RED_CANVAS_PIXEL = [200, 0, 0, 255];

let consoleOutput: ReturnType<typeof collectConsole>;

test.beforeEach(async ({ page }, testInfo) => {
    consoleOutput = collectConsole(page);
    // Timing assertions need resources to load quickly so the measured time is the print delay
    await installPrintCapture(page, { slowImages: !testInfo.tags.includes("@timing") });
    await page.goto("/");
    await expect(page.getByRole("tab", { name: "Basic Class Component" })).toBeVisible();
});

test.afterEach(async ({ page }) => {
    // The library must only ever print the iframe, never the page itself
    expect(await topLevelPrintCalls(page)).toBe(0);
    // No uncaught exceptions, whatever the example
    expect(consoleOutput.pageErrors).toEqual([]);
});

async function openTab(page: Page, name: string) {
    await page.getByRole("tab", { name, exact: true }).click();
    await expect(page.getByRole("tab", { name, exact: true })).toHaveAttribute("aria-selected", "true");
    const panel = page.locator(".react-tabs__tab-panel--selected");
    // Wait for the effects that paint the canvas and attach the shadow root
    await expect(panel.locator(".relativeCSS")).toBeVisible();
    return panel;
}

/** Computed styles of the same probes on the live page, to compare print fidelity against */
async function liveStyles(page: Page, selectors: string[]): Promise<Record<string, ComputedStyleSubset>> {
    return page.evaluate((sels) => {
        const panel = document.querySelector(".react-tabs__tab-panel--selected")!;
        const result: Record<string, ComputedStyleSubset> = {};
        for (const selector of sels) {
            const el = panel.querySelector(selector);
            if (el) {
                const computed = getComputedStyle(el);
                result[selector] = {
                    color: computed.color,
                    backgroundColor: computed.backgroundColor,
                    fontFamily: computed.fontFamily,
                    fontWeight: computed.fontWeight,
                    fontStyle: computed.fontStyle,
                };
            }
        }
        return result;
    }, selectors);
}

function logged(text: string) {
    return consoleOutput.messages.some((message) => message.text.includes(text));
}

/** Shared assertions for every example that prints `ComponentToPrint` with global styles */
async function expectFaithfulPrint(page: Page, snapshot: PrintSnapshot) {
    // Every probed element is printed and looks exactly as it does on screen
    const live = await liveStyles(page, Object.keys(snapshot.styles));
    for (const [selector, printed] of Object.entries(snapshot.styles)) {
        expect(printed, `${selector} should be printed`).not.toBeNull();
        expect(printed, `${selector} should print with its on-screen styles`).toEqual(live[selector]);
    }

    // Concrete values, so a regression that breaks the page AND the print is still caught
    expect(snapshot.styles[".column1"]?.color).toBe("rgb(255, 0, 0)");
    expect(snapshot.styles[".testClass"]?.backgroundColor).toBe("rgba(76, 175, 80, 0.3)");
    expect(snapshot.styles[".multi-rel"]?.backgroundColor).toBe("rgb(128, 0, 128)");
    // `document.adoptedStyleSheets` are rebuilt in the iframe
    expect(snapshot.styles[".adopted-sheet"]?.backgroundColor).toBe("rgb(0, 128, 128)");
    expect(snapshot.styles[".internalCustomFontInterThin"]).toMatchObject({
        fontFamily: "Inter",
        fontWeight: "100",
    });
    expect(snapshot.styles[".internalCustomFrontInterBlackItalic"]).toMatchObject({
        fontFamily: "Inter",
        fontStyle: "italic",
        fontWeight: "900",
    });

    // Canvas paint is copied (cloneNode alone does not copy it)
    expect(snapshot.canvasPixels).toEqual([RED_CANVAS_PIXEL]);

    // Every image finished loading before printing
    expect(snapshot.images.length).toBe(2);
    for (const image of snapshot.images) {
        expect(image, `${image.src} should be loaded`).toMatchObject({ complete: true });
        expect(image.naturalWidth, `${image.src} should have decoded`).toBeGreaterThan(0);
    }
    expect(snapshot.videoCount).toBe(3);

    // Disabled <link>s are never copied
    expect(snapshot.headLinks.map((link) => link.href)).not.toContainEqual(expect.stringContaining("disabled.css"));
    // Stylesheet <link>s are copied and have loaded
    const stylesheetLinks = snapshot.headLinks.filter((link) => link.rel.split(" ").includes("stylesheet"));
    expect(stylesheetLinks.length).toBeGreaterThan(0);
    for (const link of stylesheetLinks) {
        expect(link, `${link.href} should have loaded`).toMatchObject({ hasSheet: true });
    }
}

test.describe("Basic Class Component", () => {
    test("prints a faithful copy of the content, then calls onAfterPrint", async ({ page }) => {
        const panel = await openTab(page, "Basic Class Component");
        await panel.getByRole("button", { name: "Print" }).click();

        const [snapshot] = await waitForPrints(page, 1);

        await expectFaithfulPrint(page, snapshot);
        expect(snapshot.bodyText).toContain("Custom Text Here");
        expect(snapshot.hasDefaultPageStyle).toBe(true);

        // documentTitle is applied to both documents while printing, then restored
        expect(snapshot.ownerTitle).toBe("AwesomeFileName");
        expect(snapshot.frameTitle).toBe("AwesomeFileName");
        await expect(page).toHaveTitle(ORIGINAL_TITLE);

        // `fonts` are loaded into the iframe before printing
        expect(snapshot.fonts).toEqual(expect.arrayContaining([
            { family: "Inter", style: "normal", weight: "100", status: "loaded" },
            { family: "Inter", style: "italic", weight: "900", status: "loaded" },
        ]));

        // Shadow roots are only copied with `copyShadowRoots`
        expect(snapshot.shadowRootTexts).toEqual([]);

        // Lifecycle callbacks run in order, and the iframe is removed afterwards
        await expect.poll(() => logged("`onAfterPrint` called")).toBe(true);
        const before = consoleOutput.messages.findIndex((m) => m.text.includes("`onBeforePrint` called"));
        const after = consoleOutput.messages.findIndex((m) => m.text.includes("`onAfterPrint` called"));
        expect(before).toBeGreaterThanOrEqual(0);
        expect(before).toBeLessThan(after);
        await expect(page.locator("#printWindow")).toHaveCount(0);
    });

    test("prints the current state of form controls", async ({ page }) => {
        const panel = await openTab(page, "Basic Class Component");

        await panel.locator("input:not([type])").fill("Hello printer");
        await panel.locator("input[type=checkbox]").check();
        await panel.locator("input[type=date]").fill("2026-12-12");
        await panel.locator("#red").check();
        await panel.locator("select").selectOption("audi");
        await panel.locator("textarea").fill("Some notes");

        await panel.getByRole("button", { name: "Print" }).click();
        const [snapshot] = await waitForPrints(page, 1);

        expect(snapshot.form).toEqual({
            text: "Hello printer",
            checkbox: true,
            date: "2026-12-12",
            radio: "red",
            select: "audi",
            textarea: "Some notes",
        });
    });

    test("can print repeatedly, with only one print iframe at a time", async ({ page }) => {
        const panel = await openTab(page, "Basic Class Component");
        const button = panel.getByRole("button", { name: "Print" });

        await button.click();
        await waitForPrints(page, 1);
        await expect(page.locator("#printWindow")).toHaveCount(0);

        await button.click();
        const snapshots = await waitForPrints(page, 2);
        await expect(page.locator("#printWindow")).toHaveCount(0);

        // The second print is just as complete as the first
        expect(snapshots[1].bodyText).toBe(snapshots[0].bodyText);
        expect(snapshots[1].canvasPixels).toEqual([RED_CANVAS_PIXEL]);
    });
});

test.describe("Custom Print", () => {
    test("hands the iframe to the custom print function instead of printing", async ({ page }) => {
        const panel = await openTab(page, "Custom Print");
        await panel.getByRole("button", { name: "Print" }).click();

        // The iframe is mounted while the custom print function runs (it takes 1.5s)...
        await expect(page.locator("#printWindow")).toBeAttached();
        await expect(page.frameLocator("#printWindow").locator(".testClass")).toBeVisible();

        // ...and removed once the returned Promise resolves
        await expect.poll(() => logged("Mock custom print of iframe complete")).toBe(true);
        await expect(page.locator("#printWindow")).toHaveCount(0);

        // The native print dialog was never opened
        expect(await page.evaluate(() => window.__printSnapshots!.length)).toBe(0);
    });
});

test.describe("Lazy Content", () => {
    test("prints content passed to the print function at call time", async ({ page }) => {
        const panel = await openTab(page, "Lazy Content");
        await panel.getByRole("button", { name: "Print" }).click();

        const [snapshot] = await waitForPrints(page, 1);
        await expectFaithfulPrint(page, snapshot);
        expect(snapshot.ownerTitle).toBe("SuperFileName");
        await expect(page).toHaveTitle(ORIGINAL_TITLE);
    });
});

test.describe("On Before Print", () => {
    test("waits for onBeforePrint to resolve, printing the updated content", async ({ page }) => {
        const panel = await openTab(page, "On Before Print");
        await expect(panel).toContainText("Some cool original text");

        await panel.getByRole("button", { name: "Print" }).click();

        // While onBeforePrint is pending, nothing has been printed
        await expect(panel.locator(".indicator")).toHaveText("onBeforePrint: Loading...");
        expect(await page.evaluate(() => window.__printSnapshots!.length)).toBe(0);

        const [snapshot] = await waitForPrints(page, 1);
        expect(snapshot.bodyText).toContain("New, Updated Text!");
        expect(snapshot.bodyText).not.toContain("Loading new text...");
        expect(snapshot.bodyText).not.toContain("Some cool original text");
        await expectFaithfulPrint(page, snapshot);
    });
});

test.describe("Copy Shadow Root Content", () => {
    test("copies shadow roots and their adopted stylesheets", async ({ page }) => {
        const panel = await openTab(page, "Copy Shadow Root Content");
        await panel.getByRole("button", { name: "Print" }).click();

        const [snapshot] = await waitForPrints(page, 1);
        await expectFaithfulPrint(page, snapshot);
        expect(snapshot.ownerTitle).toBe("WithCopiedShadowRoot");

        expect(snapshot.shadowRootTexts).toEqual(["Shadow DOM Content"]);
        // The shadow root's adoptedStyleSheets are rebuilt inside the iframe
        expect(snapshot.shadowContentStyles).toEqual([
            expect.objectContaining({ color: "rgb(255, 140, 0)", fontWeight: "700" }),
        ]);
    });
});

test.describe("Dynamic Document Title", () => {
    test("evaluates the documentTitle function at print time", async ({ page }) => {
        const panel = await openTab(page, "Dynamic Document Title");
        await panel.getByRole("button", { name: "Print with Dynamic Timestamp" }).click();

        const [snapshot] = await waitForPrints(page, 1);
        expect(snapshot.ownerTitle).toMatch(/^PrintedDocument_\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/);
        expect(snapshot.frameTitle).toBe(snapshot.ownerTitle);
        await expect(page).toHaveTitle(ORIGINAL_TITLE);
    });
});

test.describe("Custom Options", () => {
    test("applies bodyClass, pageStyle, printIframeProps, printDelay and preserveAfterPrint", { tag: "@timing" }, async ({ page }) => {
        const panel = await openTab(page, "Custom Options");

        const clickedAt = await page.evaluate(() => performance.now());
        await panel.getByRole("button", { name: "Print" }).click();
        const [snapshot] = await waitForPrints(page, 1);

        await expectFaithfulPrint(page, snapshot);
        expect(snapshot.bodyClasses).toEqual(expect.arrayContaining(["print-body", "custom-options"]));
        expect(snapshot.headStyleTexts).toContain("@page { size: A4 portrait; margin: 12mm; }");
        // A custom pageStyle replaces the default one
        expect(snapshot.hasDefaultPageStyle).toBe(false);
        expect(snapshot.iframe).toEqual({ width: "800", height: "600" });
        // printDelay: 1000 (default is 500). Resources load near-instantly in this test, so
        // printing any earlier means the option was ignored
        expect(snapshot.printedAt - clickedAt).toBeGreaterThanOrEqual(1000);

        // preserveAfterPrint keeps the iframe mounted after onAfterPrint
        await expect.poll(() => logged("`onAfterPrint` called")).toBe(true);
        await expect(page.locator("#printWindow")).toHaveCount(1);

        // Printing again replaces the preserved iframe rather than stacking a second one
        await panel.getByRole("button", { name: "Print" }).click();
        await waitForPrints(page, 2);
        await expect(page.locator("#printWindow")).toHaveCount(1);
    });
});

test.describe("Ignore Global Styles", () => {
    test("does not copy the page's global styles", async ({ page }) => {
        const panel = await openTab(page, "Ignore Global Styles");
        await panel.getByRole("button", { name: "Print" }).click();

        const [snapshot] = await waitForPrints(page, 1);
        expect(snapshot.ownerTitle).toBe("UnstyledFileName");
        expect(snapshot.bodyText).toContain("Custom Text Here");

        // Only the default page style is in <head>: no global <style>s or <link>s were copied
        expect(snapshot.headLinks).toEqual([]);
        expect(snapshot.headStyleTexts).toHaveLength(1);
        expect(snapshot.hasDefaultPageStyle).toBe(true);
        expect(snapshot.styles[".column1"]?.color).not.toBe("rgb(255, 0, 0)");
        expect(snapshot.styles[".multi-rel"]?.backgroundColor).toBe("rgba(0, 0, 0, 0)");

        // Content is still complete
        expect(snapshot.canvasPixels).toEqual([RED_CANVAS_PIXEL]);
    });
});

test.describe("On Print Error", () => {
    test("routes an onBeforePrint rejection to onPrintError without printing", async ({ page }) => {
        const panel = await openTab(page, "On Print Error");
        await panel.getByRole("button", { name: "Print (failing onBeforePrint)" }).click();

        await expect(panel.getByRole("alert")).toHaveText("onBeforePrint: Data for the printout failed to load");
        await expect(page.locator("#printWindow")).toHaveCount(0);
        expect(await page.evaluate(() => window.__printSnapshots!.length)).toBe(0);
    });

    test("routes a custom print rejection to onPrintError", async ({ page }) => {
        const panel = await openTab(page, "On Print Error");
        await panel.getByRole("button", { name: "Print (failing custom print)" }).click();

        await expect(panel.getByRole("alert")).toHaveText("print: The custom print service is unavailable");
        expect(await page.evaluate(() => window.__printSnapshots!.length)).toBe(0);
    });
});
