import { readFileSync } from "fs";
import { resolve } from "path";
import { expect, type Locator, type Page } from "@playwright/test";

/** Elements of the examples app whose computed styles are recorded at print time */
export const EXAMPLE_STYLE_SELECTORS = [
    ".column1",
    ".multi-rel",
    ".as-style",
    ".testClass",
    ".relativeCSS",
    ".internalCustomFontInterThin",
    ".internalCustomFrontInterBlackItalic",
    ".fontLoadedByScript",
    ".adopted-sheet",
];

export interface ComputedStyleSubset {
    color: string;
    backgroundColor: string;
    fontFamily: string;
    fontWeight: string;
    fontStyle: string;
    borderTopColor: string;
    borderTopStyle: string;
    borderTopWidth: string;
}

export interface PrintSnapshot {
    /** `performance.now()` of the top window when `print()` was called */
    printedAt: number;
    /** `performance.now()` of the top window when the print iframe fired `load` */
    iframeLoadedAt: number | null;
    /** The print iframe's attributes */
    iframe: {
        width: string | null;
        height: string | null;
        allow: string | null;
        referrerPolicy: string | null;
    };
    bodyClasses: string[];
    /** Text of every `<style>` in the print iframe's `<head>` */
    headStyleTexts: string[];
    /** `document.title` of the page that owns the print iframe, at the moment of printing */
    ownerTitle: string;
    /** `document.title` of the print iframe, at the moment of printing */
    frameTitle: string;
    bodyText: string;
    styles: Record<string, ComputedStyleSubset | null>;
    /** RGBA of the pixel at (95, 50) of each canvas, which the examples paint red */
    canvasPixels: number[][];
    form: {
        text: string | null;
        checkbox: boolean | null;
        date: string | null;
        radio: string | null;
        select: string | null;
        textarea: string | null;
    };
    images: { src: string; complete: boolean; naturalWidth: number }[];
    videoCount: number;
    /** `readyState` of each video in the print iframe; 2 or more means a frame has loaded */
    videoReadyStates: number[];
    fonts: { family: string; style: string; weight: string; status: string }[];
    headLinks: { href: string | null; rel: string; as: string | null; hasSheet: boolean }[];
    /** Text content of every shadow root in the print iframe */
    shadowRootTexts: string[];
    /** Computed styles of `.shadow-content` inside each shadow root */
    shadowContentStyles: ComputedStyleSubset[];
}

declare global {
    interface Window {
        __printSnapshots?: PrintSnapshot[];
        __topLevelPrintCalls?: number;
        __printIframeLoadedAt?: number;
        __imagesReleasedAt?: number;
        __titleChanges?: TitleChange[];
        __consoleErrors?: string[];
    }
}

/** A change to the top document's title */
export interface TitleChange {
    title: string;
    /** `performance.now()` when the change was observed */
    at: number;
}

/** A comment from the library's default page style, used to tell it apart from a custom one */
export const DEFAULT_PAGE_STYLE_MARKER = "Remove browser default header (title) and footer (url)";

/** How long external images are held after Print is clicked; longer than the default printDelay */
const IMAGE_HOLD_AFTER_CLICK_MS = 1500;

/**
 * Only the examples' external `<img>` is held. The `<video>` poster is not: the library also waits
 * for posters, so holding one would delay printing anyway and hide a missing `<img>` preload.
 */
const HELD_IMAGE_HOST = "www.google.com";

const EXAMPLES_DIR = resolve(__dirname, "../examples");
const TEST_IMAGE = readFileSync(resolve(EXAMPLES_DIR, "test_image.png"));
const TEST_FONT = readFileSync(resolve(EXAMPLES_DIR, "fonts/Inter-Thin.woff2"));

export interface PrintCapture {
    /**
     * Clicks a print button. When images are held, they are released shortly afterwards (later
     * than the library would print if it did not wait for them).
     */
    clickPrint(button: Locator): Promise<void>;
    /** `performance.now()` when held images were released, or undefined if they never were */
    imagesReleasedAt(): Promise<number | undefined>;
    dispose(): Promise<void>;
}

/**
 * Makes a page deterministic for printing tests:
 * - Every request leaving localhost is stubbed (images/fonts served from local fixtures, anything
 *   else aborted), so tests never depend on third-party availability.
 * - With `holdImages` (the default), the external `<img>` response is held until shortly after
 *   Print is clicked. The page can never load or cache it early, so if the library prints without
 *   waiting for images, the snapshot shows it unloaded. Load pages with
 *   `waitUntil: "domcontentloaded"`, since held images also hold the page's `load` event.
 * - `print()` is replaced in every frame. When the library calls the print iframe's `print()`, a
 *   snapshot of exactly what would be printed is recorded on the top window. Calls to the top
 *   window's `print()` (which the library must never make) are counted separately.
 */
export async function installPrintCapture(
    page: Page,
    {
        holdImages = true,
        styleSelectors = EXAMPLE_STYLE_SELECTORS,
    }: { holdImages?: boolean; styleSelectors?: string[] } = {},
): Promise<PrintCapture> {
    let releaseImages: () => void = () => undefined;
    const imagesReleased = holdImages
        ? new Promise<void>((resolve) => { releaseImages = resolve; })
        : Promise.resolve();
    let released = !holdImages;

    async function release() {
        if (released) {
            return;
        }
        released = true;
        await page.evaluate(() => { window.__imagesReleasedAt = performance.now(); });
        releaseImages();
    }

    await page.route((url) => url.hostname !== "localhost" && url.hostname !== "127.0.0.1", async (route) => {
        const type = route.request().resourceType();
        if (type === "image") {
            if (new URL(route.request().url()).hostname === HELD_IMAGE_HOST) {
                await imagesReleased;
            }
            return route.fulfill({ body: TEST_IMAGE, contentType: "image/png" });
        }
        if (type === "font") {
            return route.fulfill({ body: TEST_FONT, contentType: "font/woff2" });
        }
        // Videos and anything else: fail fast, which also exercises the library's error handling
        return route.abort();
    });

    await page.addInitScript((selectors: string[]) => {
        if (window === window.top) {
            window.__printSnapshots = [];
            window.__topLevelPrintCalls = 0;
            window.__titleChanges = [];

            // The library logs arrays of messages, which a console message's text doesn't spell out
            window.__consoleErrors = [];
            const consoleError = console.error.bind(console);
            console.error = (...args: unknown[]) => {
                window.__consoleErrors!.push(args.flat().map(String).join(" "));
                consoleError(...args);
            };

            window.print = () => {
                window.__topLevelPrintCalls = (window.__topLevelPrintCalls ?? 0) + 1;
            };

            new MutationObserver((mutations) => {
                const at = performance.now();
                for (const mutation of mutations) {
                    // Setting `document.title` replaces the <title>'s text node. Each added node keeps
                    // its own text, so a title set and restored in the same task is logged twice.
                    if (mutation.target instanceof HTMLTitleElement) {
                        mutation.addedNodes.forEach((node) => {
                            window.__titleChanges!.push({ title: node.textContent ?? "", at });
                        });
                    }
                    // Record when each print iframe loads, so delays can be measured from that point
                    mutation.addedNodes.forEach((node) => {
                        if (node instanceof HTMLIFrameElement && node.id === "printWindow") {
                            node.addEventListener("load", () => {
                                window.__printIframeLoadedAt = performance.now();
                            });
                        }
                    });
                }
            }).observe(document, { childList: true, subtree: true });
            return;
        }

        window.print = () => {
            const doc = document;
            const top = window.top!;

            const pick = <T extends Element>(selector: string) => doc.querySelector<T>(selector);
            const checkedRadio = pick<HTMLInputElement>("input[type=radio]:checked");

            const styleOf = (el: Element): ComputedStyleSubset => {
                const computed = getComputedStyle(el);
                return {
                    color: computed.color,
                    backgroundColor: computed.backgroundColor,
                    fontFamily: computed.fontFamily,
                    fontWeight: computed.fontWeight,
                    fontStyle: computed.fontStyle,
                    borderTopColor: computed.borderTopColor,
                    borderTopStyle: computed.borderTopStyle,
                    borderTopWidth: computed.borderTopWidth,
                };
            };

            const styles: PrintSnapshot["styles"] = {};
            for (const selector of selectors) {
                const el = pick(selector);
                styles[selector] = el ? styleOf(el) : null;
            }

            const shadowRoots = Array.from(doc.querySelectorAll("*"))
                .map((el) => el.shadowRoot)
                .filter((root): root is ShadowRoot => !!root);
            const frameElement = window.frameElement;

            const snapshot: PrintSnapshot = {
                printedAt: top.performance.now(),
                iframeLoadedAt: top.__printIframeLoadedAt ?? null,
                iframe: {
                    width: frameElement?.getAttribute("width") ?? null,
                    height: frameElement?.getAttribute("height") ?? null,
                    allow: frameElement?.getAttribute("allow") ?? null,
                    referrerPolicy: frameElement?.getAttribute("referrerpolicy") ?? null,
                },
                bodyClasses: Array.from(doc.body.classList),
                headStyleTexts: Array.from(doc.head.querySelectorAll("style")).map((style) => style.textContent ?? ""),
                ownerTitle: top.document.title,
                frameTitle: doc.title,
                bodyText: doc.body.innerText,
                styles,
                canvasPixels: Array.from(doc.querySelectorAll("canvas")).map((canvas) =>
                    Array.from(canvas.getContext("2d")?.getImageData(95, 50, 1, 1).data ?? []),
                ),
                form: {
                    text: pick<HTMLInputElement>("input:not([type])")?.value ?? null,
                    checkbox: pick<HTMLInputElement>("input[type=checkbox]")?.checked ?? null,
                    date: pick<HTMLInputElement>("input[type=date]")?.value ?? null,
                    radio: checkedRadio ? checkedRadio.id : null,
                    select: pick<HTMLSelectElement>("select")?.value ?? null,
                    textarea: pick<HTMLTextAreaElement>("textarea")?.value ?? null,
                },
                images: Array.from(doc.images).map((img) => ({
                    src: img.getAttribute("src") ?? "",
                    complete: img.complete,
                    naturalWidth: img.naturalWidth,
                })),
                videoCount: doc.querySelectorAll("video").length,
                videoReadyStates: Array.from(doc.querySelectorAll("video")).map((video) => video.readyState),
                fonts: Array.from(doc.fonts).map((font) => ({
                    family: font.family.replace(/["']/g, ""),
                    style: font.style,
                    weight: font.weight,
                    status: font.status,
                })),
                headLinks: Array.from(doc.head.querySelectorAll("link")).map((link) => ({
                    href: link.getAttribute("href"),
                    rel: link.rel,
                    as: link.getAttribute("as"),
                    hasSheet: !!link.sheet,
                })),
                shadowRootTexts: shadowRoots.map((root) => root.textContent ?? ""),
                shadowContentStyles: shadowRoots
                    .map((root) => root.querySelector(".shadow-content"))
                    .filter((el): el is Element => !!el)
                    .map(styleOf),
            };

            top.__printSnapshots!.push(snapshot);
        };
    }, styleSelectors);

    return {
        async clickPrint(button: Locator) {
            await button.click();
            if (!released) {
                setTimeout(() => { void release().catch(() => undefined); }, IMAGE_HOLD_AFTER_CLICK_MS);
            }
        },
        imagesReleasedAt() {
            return page.evaluate(() => window.__imagesReleasedAt);
        },
        async dispose() {
            // Let held requests finish so the page closes cleanly
            released = true;
            releaseImages();
            await page.unrouteAll({ behavior: "ignoreErrors" });
        },
    };
}

/**
 * Waits until the library has called the print iframe's `print()` `count` times. Pass a shorter
 * `timeout` and a `message` when printing should be quick, so a hang fails fast and says why.
 */
export async function waitForPrints(
    page: Page,
    count: number,
    { timeout = 15_000, message }: { timeout?: number; message?: string } = {},
): Promise<PrintSnapshot[]> {
    await expect
        .poll(() => page.evaluate(() => window.__printSnapshots?.length ?? 0), { timeout, message })
        .toBe(count);
    return page.evaluate(() => window.__printSnapshots!);
}

export function printCount(page: Page): Promise<number> {
    return page.evaluate(() => window.__printSnapshots?.length ?? 0);
}

/** The text of every `console.error` call on the top window, including the library's array messages */
export function consoleErrors(page: Page): Promise<string[]> {
    return page.evaluate(() => window.__consoleErrors ?? []);
}

/** Every change to the top document's title since the page loaded, oldest first */
export function titleChanges(page: Page): Promise<TitleChange[]> {
    return page.evaluate(() => window.__titleChanges ?? []);
}

export function topLevelPrintCalls(page: Page): Promise<number> {
    return page.evaluate(() => window.__topLevelPrintCalls ?? 0);
}

/** Collects console output and uncaught page errors for later assertions */
export function collectConsole(page: Page) {
    const messages: { type: string; text: string }[] = [];
    const pageErrors: Error[] = [];
    page.on("console", (msg) => messages.push({ type: msg.type(), text: msg.text() }));
    page.on("pageerror", (error) => pageErrors.push(error));
    return { messages, pageErrors };
}
