import { devices, expect, test, type Page } from "@playwright/test";

import {
    collectConsole,
    consoleErrors,
    DEFAULT_PAGE_STYLE_MARKER,
    installPrintCapture,
    printCount,
    titleChanges,
    topLevelPrintCalls,
    waitForPrints,
    type ComputedStyleSubset,
    type PrintCapture,
    type PrintSnapshot,
} from "../printCapture";

/**
 * Drives every tab of the examples app (`npm start`) in a real browser and asserts on exactly what
 * the print iframe contains at the moment `print()` is called.
 */

const ORIGINAL_TITLE = "ReactToPrint Examples";
const RED_CANVAS_PIXEL = [200, 0, 0, 255];

let consoleOutput: ReturnType<typeof collectConsole>;
let capture: PrintCapture;

test.beforeEach(async ({ page }, testInfo) => {
    consoleOutput = collectConsole(page);
    // Timing assertions need every resource to load immediately, so the measured time is the
    // print delay alone. Every other test holds external images until after Print is clicked.
    capture = await installPrintCapture(page, { holdImages: !testInfo.tags.includes("@timing") });
    // Held images also hold the page's `load` event
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("tab", { name: "Basic Class Component" })).toBeVisible();
});

test.afterEach(async ({ page }) => {
    // The library must only ever print the iframe, never the page itself
    expect(await topLevelPrintCalls(page)).toBe(0);
    // No uncaught exceptions, whatever the example
    expect(consoleOutput.pageErrors).toEqual([]);
    await capture.dispose();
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
                    borderTopColor: computed.borderTopColor,
                    borderTopStyle: computed.borderTopStyle,
                    borderTopWidth: computed.borderTopWidth,
                };
            }
        }
        return result;
    }, selectors);
}

function logged(text: string) {
    return consoleOutput.messages.some((message) => message.text.includes(text));
}

/**
 * Milliseconds from the print iframe's `print()` call until the page title was set back to the
 * original, after the library had set it to the printed title
 */
async function msUntilTitleRestored(page: Page, snapshot: PrintSnapshot) {
    const changes = await titleChanges(page);
    const applied = changes.findIndex((change) => change.title === snapshot.ownerTitle);
    expect(applied, "the printed title should have been applied").toBeGreaterThanOrEqual(0);
    const restored = changes.slice(applied + 1).find((change) => change.title === ORIGINAL_TITLE);
    expect(restored, "the original title should have been restored").toBeDefined();
    return restored!.at - snapshot.printedAt;
}

/** Errors the library logged about the print iframe itself (not about loading its resources) */
async function printIframeErrors(page: Page) {
    return (await consoleErrors(page)).filter((error) => error.includes("print iframe"));
}

function hasDefaultPageStyle(snapshot: PrintSnapshot) {
    return snapshot.headStyleTexts.some((text) => text.includes(DEFAULT_PAGE_STYLE_MARKER));
}

/**
 * Shared assertions for every example that prints `ComponentToPrint` with global styles and the
 * custom `fonts`. `printOnlyStyles` lists styles that intentionally differ from the screen.
 */
async function expectFaithfulPrint(
    page: Page,
    snapshot: PrintSnapshot,
    printOnlyStyles: Record<string, Partial<ComputedStyleSubset>> = {},
) {
    // Every probed element is printed and looks exactly as it does on screen
    const live = await liveStyles(page, Object.keys(snapshot.styles));
    for (const [selector, printed] of Object.entries(snapshot.styles)) {
        expect(printed, `${selector} should be printed`).not.toBeNull();
        expect(printed, `${selector} should print with its on-screen styles`).toEqual({
            ...live[selector],
            ...printOnlyStyles[selector],
        });
    }

    // Concrete values, so a regression that breaks the page AND the print is still caught
    expect(snapshot.styles[".column1"]?.color).toBe("rgb(255, 0, 0)");
    expect(snapshot.styles[".testClass"]?.backgroundColor).toBe("rgba(76, 175, 80, 0.3)");
    expect(snapshot.styles[".multi-rel"]?.backgroundColor).toBe("rgb(128, 0, 128)");
    expect(snapshot.styles[".as-style"]?.backgroundColor).toBe("rgb(0, 0, 255)");
    expect(snapshot.styles[".relativeCSS"]).toMatchObject({
        borderTopColor: "rgb(255, 0, 0)",
        borderTopWidth: "1px",
    });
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

    // The `fonts` option loads each font into the iframe before printing. InterLoadedByScript
    // exists only through the FontFace API (no @font-face anywhere), so only `fonts` can provide it.
    expect(snapshot.styles[".fontLoadedByScript"]?.fontFamily).toBe("InterLoadedByScript");
    expect(snapshot.fonts).toEqual(expect.arrayContaining([
        { family: "Inter", style: "normal", weight: "100", status: "loaded" },
        { family: "Inter", style: "italic", weight: "900", status: "loaded" },
        { family: "InterLoadedByScript", style: "normal", weight: "100", status: "loaded" },
    ]));

    // Canvas paint is copied (cloneNode alone does not copy it)
    expect(snapshot.canvasPixels).toEqual([RED_CANVAS_PIXEL]);

    // Every image finished loading before printing...
    expect(snapshot.images.length).toBe(2);
    for (const image of snapshot.images) {
        expect(image, `${image.src} should be loaded`).toMatchObject({ complete: true });
        expect(image.naturalWidth, `${image.src} should have decoded`).toBeGreaterThan(0);
    }
    // ...because the library waited for them: images were held until after Print was clicked
    const releasedAt = await capture.imagesReleasedAt();
    if (releasedAt !== undefined) {
        expect(snapshot.printedAt).toBeGreaterThanOrEqual(releasedAt);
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
    // `<link as="style">` preloads are copied as-is
    expect(snapshot.headLinks).toContainEqual(expect.objectContaining({
        href: "./styles/as-style.css",
        rel: "preload",
        as: "style",
    }));
}

test.describe("Basic Class Component", () => {
    test("prints a faithful copy of the content, then calls onAfterPrint", async ({ page }) => {
        const panel = await openTab(page, "Basic Class Component");
        await capture.clickPrint(panel.getByRole("button", { name: "Print" }));

        const [snapshot] = await waitForPrints(page, 1);

        await expectFaithfulPrint(page, snapshot);
        expect(snapshot.bodyText).toContain("Custom Text Here");
        expect(hasDefaultPageStyle(snapshot)).toBe(true);

        // documentTitle is applied to both documents while printing, then restored
        expect(snapshot.ownerTitle).toBe("AwesomeFileName");
        expect(snapshot.frameTitle).toBe("AwesomeFileName");
        await expect(page).toHaveTitle(ORIGINAL_TITLE);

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

        await capture.clickPrint(panel.getByRole("button", { name: "Print" }));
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

        await capture.clickPrint(button);
        await waitForPrints(page, 1);
        await expect(page.locator("#printWindow")).toHaveCount(0);

        await capture.clickPrint(button);
        const snapshots = await waitForPrints(page, 2);
        await expect(page.locator("#printWindow")).toHaveCount(0);

        // The second print is just as complete as the first
        expect(snapshots[1].bodyText).toBe(snapshots[0].bodyText);
        expect(snapshots[1].canvasPixels).toEqual([RED_CANVAS_PIXEL]);
        expect(snapshots[1].images.every((image) => image.complete && image.naturalWidth > 0)).toBe(true);
    });

    test("prints once, without errors, when Print is clicked again before printing starts", async ({ page }) => {
        const panel = await openTab(page, "Basic Class Component");
        const button = panel.getByRole("button", { name: "Print" });

        await capture.clickPrint(button);
        await button.click();

        const [snapshot] = await waitForPrints(page, 1);
        await expectFaithfulPrint(page, snapshot);
        await expect(page.locator("#printWindow")).toHaveCount(0);
        // Long enough for the replaced print to have printed or logged, had it still been running
        await page.waitForTimeout(1000);
        expect(await printCount(page)).toBe(1);
        expect(await printIframeErrors(page)).toEqual([]);
    });
});

test.describe("Custom Print", () => {
    test("hands the print iframe to the custom print function instead of printing", async ({ page }) => {
        const panel = await openTab(page, "Custom Print");
        const completed = page.waitForEvent("console", (msg) => msg.text().includes("Mock custom print of iframe complete"));

        await capture.clickPrint(panel.getByRole("button", { name: "Print" }));

        // The iframe is mounted while the custom print function runs (it takes 1.5s)...
        await expect(page.locator("#printWindow")).toBeAttached();
        await expect(page.frameLocator("#printWindow").locator(".testClass")).toBeVisible();

        // ...the function receives that iframe...
        const message = await completed;
        const receivedId = await message.args()[1].evaluate((el) => el instanceof HTMLIFrameElement ? el.id : null);
        expect(receivedId).toBe("printWindow");

        // ...and it is removed once the returned Promise resolves
        await expect(page.locator("#printWindow")).toHaveCount(0);

        // The native print dialog was never opened
        expect(await printCount(page)).toBe(0);
    });
});

test.describe("Lazy Content", () => {
    test("prints content passed to the print function at call time", async ({ page }) => {
        const panel = await openTab(page, "Lazy Content");
        await capture.clickPrint(panel.getByRole("button", { name: "Print" }));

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

        await capture.clickPrint(panel.getByRole("button", { name: "Print" }));

        // While onBeforePrint is pending, nothing has been printed
        await expect(panel.locator(".indicator")).toHaveText("onBeforePrint: Loading...");
        expect(await printCount(page)).toBe(0);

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
        await capture.clickPrint(panel.getByRole("button", { name: "Print" }));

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
        await capture.clickPrint(panel.getByRole("button", { name: "Print with Dynamic Timestamp" }));

        const [snapshot] = await waitForPrints(page, 1);
        expect(snapshot.ownerTitle).toMatch(/^PrintedDocument_\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z$/);
        expect(snapshot.frameTitle).toBe(snapshot.ownerTitle);
        await expect(page).toHaveTitle(ORIGINAL_TITLE);

        // Desktop print dialogs read the title synchronously, so it is restored straight away
        expect(await msUntilTitleRestored(page, snapshot)).toBeLessThan(100);
    });
});

test.describe("On a mobile browser", () => {
    // The library detects mobile browsers by user agent alone
    test.use({ userAgent: devices["Pixel 7"].userAgent });

    test("keeps documentTitle applied while the print dialog opens, then restores it", async ({ page }) => {
        const panel = await openTab(page, "Basic Class Component");
        await capture.clickPrint(panel.getByRole("button", { name: "Print" }));

        const [snapshot] = await waitForPrints(page, 1);
        expect(snapshot.ownerTitle).toBe("AwesomeFileName");
        expect(snapshot.frameTitle).toBe("AwesomeFileName");

        // Mobile print dialogs read the title after print() returns (#791), so the library waits
        // before restoring it, and only then calls onAfterPrint and removes the iframe
        await expect(page).toHaveTitle(ORIGINAL_TITLE);
        expect(await msUntilTitleRestored(page, snapshot)).toBeGreaterThanOrEqual(490);
        await expect.poll(() => logged("`onAfterPrint` called")).toBe(true);
        await expect(page.locator("#printWindow")).toHaveCount(0);
    });

    test("prints again when Print is clicked while the previous print dialog is opening", async ({ page }) => {
        const panel = await openTab(page, "Basic Class Component");
        const button = panel.getByRole("button", { name: "Print" });

        await capture.clickPrint(button);
        // Click again as soon as the first print happens: within its mobile dialog delay, before it
        // cleans up. (`waitForPrints` polls too slowly to land inside that window reliably.)
        await page.waitForFunction(() => window.__printSnapshots?.length === 1, undefined, { polling: "raf" });
        await button.click();

        const snapshots = await waitForPrints(page, 2);
        expect(snapshots[1].bodyText).toBe(snapshots[0].bodyText);
        await expect(page.locator("#printWindow")).toHaveCount(0);
        expect(await printIframeErrors(page)).toEqual([]);
    });
});

test.describe("Custom Options", () => {
    test("applies bodyClass, pageStyle, printIframeProps, printDelay and preserveAfterPrint", { tag: "@timing" }, async ({ page }) => {
        const panel = await openTab(page, "Custom Options");

        await capture.clickPrint(panel.getByRole("button", { name: "Print" }));
        const [snapshot] = await waitForPrints(page, 1);

        // bodyClass lets print-only CSS apply: `.print-body .relativeCSS` dashes the border
        expect(snapshot.bodyClasses).toEqual(expect.arrayContaining(["print-body", "custom-options"]));
        await expectFaithfulPrint(page, snapshot, { ".relativeCSS": { borderTopStyle: "dashed" } });

        // A custom pageStyle replaces the default one
        expect(snapshot.headStyleTexts).toContain(
            "@page { margin: 12mm; } @media print { body { print-color-adjust: exact; -webkit-print-color-adjust: exact; } }",
        );
        expect(hasDefaultPageStyle(snapshot)).toBe(false);

        expect(snapshot.iframe).toEqual({
            width: "800",
            height: "600",
            allow: "fullscreen",
            referrerPolicy: "no-referrer",
        });

        // printDelay: 1000 (default 500), measured from when the iframe loaded. Every resource
        // loads immediately in this test, so printing any earlier means the option was ignored.
        expect(snapshot.iframeLoadedAt).not.toBeNull();
        expect(snapshot.printedAt - snapshot.iframeLoadedAt!).toBeGreaterThanOrEqual(1000);

        // preserveAfterPrint keeps the iframe mounted after onAfterPrint
        await expect.poll(() => logged("`onAfterPrint` called")).toBe(true);
        await expect(page.locator("#printWindow")).toHaveCount(1);

        // Printing again replaces the preserved iframe rather than stacking a second one
        await capture.clickPrint(panel.getByRole("button", { name: "Print" }));
        await waitForPrints(page, 2);
        await expect(page.locator("#printWindow")).toHaveCount(1);
    });
});

test.describe("Ignore Global Styles", () => {
    test("does not copy the page's global <style>s and <link>s", async ({ page }) => {
        const panel = await openTab(page, "Ignore Global Styles");
        await capture.clickPrint(panel.getByRole("button", { name: "Print" }));

        const [snapshot] = await waitForPrints(page, 1);
        expect(snapshot.ownerTitle).toBe("UnstyledFileName");
        expect(snapshot.bodyText).toContain("Custom Text Here");

        // Only the default page style is in <head>: no global <style>s or <link>s were copied
        expect(snapshot.headLinks).toEqual([]);
        expect(snapshot.headStyleTexts).toHaveLength(1);
        expect(hasDefaultPageStyle(snapshot)).toBe(true);
        expect(snapshot.styles[".column1"]?.color).not.toBe("rgb(255, 0, 0)");
        expect(snapshot.styles[".multi-rel"]?.backgroundColor).toBe("rgba(0, 0, 0, 0)");
        // `document.adoptedStyleSheets` are global styles too, so are not copied
        expect(await page.evaluate(() => document.adoptedStyleSheets.length)).toBeGreaterThan(0);
        expect(snapshot.styles[".adopted-sheet"]).not.toBeNull();
        expect(snapshot.styles[".adopted-sheet"]?.backgroundColor).toBe("rgba(0, 0, 0, 0)");

        // Content is still complete
        expect(snapshot.canvasPixels).toEqual([RED_CANVAS_PIXEL]);
    });
});

test.describe("On Print Error", () => {
    test("routes an onBeforePrint rejection to onPrintError without printing", async ({ page }) => {
        const panel = await openTab(page, "On Print Error");
        await capture.clickPrint(panel.getByRole("button", { name: "Print (failing onBeforePrint)" }));

        await expect(panel.getByRole("alert")).toHaveText("onBeforePrint: Data for the printout failed to load");
        await expect(page.locator("#printWindow")).toHaveCount(0);
        expect(await printCount(page)).toBe(0);
    });

    test("routes a custom print rejection to onPrintError", async ({ page }) => {
        const panel = await openTab(page, "On Print Error");
        await capture.clickPrint(panel.getByRole("button", { name: "Print (failing custom print)" }));

        await expect(panel.getByRole("alert")).toHaveText("print: The custom print service is unavailable");
        expect(await printCount(page)).toBe(0);
    });
});
