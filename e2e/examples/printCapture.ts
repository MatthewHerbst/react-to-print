import { readFileSync } from "fs";
import { resolve } from "path";
import { expect, type Page } from "@playwright/test";

/** Elements whose computed styles are recorded at print time */
const STYLE_SELECTORS = [
    ".column1",
    ".multi-rel",
    ".as-style",
    ".testClass",
    ".relativeCSS",
    ".internalCustomFontInterThin",
    ".internalCustomFrontInterBlackItalic",
    ".adopted-sheet",
] as const;

export interface ComputedStyleSubset {
    color: string;
    backgroundColor: string;
    fontFamily: string;
    fontWeight: string;
    fontStyle: string;
}

export interface PrintSnapshot {
    /** `performance.now()` of the top window when `print()` was called */
    printedAt: number;
    /** The print iframe's `width`/`height` attributes */
    iframe: { width: string | null; height: string | null };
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
    fonts: { family: string; style: string; weight: string; status: string }[];
    headLinks: { href: string | null; rel: string; hasSheet: boolean }[];
    /** Text content of every shadow root in the print iframe */
    shadowRootTexts: string[];
    /** Computed styles of `.shadow-content` inside each shadow root */
    shadowContentStyles: ComputedStyleSubset[];
    hasDefaultPageStyle: boolean;
}

declare global {
    interface Window {
        __printSnapshots?: PrintSnapshot[];
        __topLevelPrintCalls?: number;
    }
}

const EXAMPLES_DIR = resolve(__dirname, "../../examples");
const TEST_IMAGE = readFileSync(resolve(EXAMPLES_DIR, "test_image.png"));
const TEST_FONT = readFileSync(resolve(EXAMPLES_DIR, "fonts/Inter-Thin.woff2"));
const SLOW_RESOURCE_MS = 1500;

/**
 * Makes a page deterministic for printing tests:
 * - Every request leaving localhost is stubbed (images/fonts served from local fixtures, anything
 *   else aborted), so tests never depend on third-party availability. External images respond
 *   slowly by default (`slowImages`), so printing before resources have loaded is detectable.
 * - `print()` is replaced in every frame. When the library calls the print iframe's `print()`, a
 *   snapshot of exactly what would be printed is recorded on the top window. Calls to the top
 *   window's `print()` (which the library must never make) are counted separately.
 */
export async function installPrintCapture(page: Page, { slowImages = true }: { slowImages?: boolean } = {}) {
    await page.route((url) => url.hostname !== "localhost" && url.hostname !== "127.0.0.1", async (route) => {
        const type = route.request().resourceType();
        if (type === "image") {
            // Respond slower than the default print delay (500ms), so printing before images
            // have loaded is caught rather than hidden by the delay
            if (slowImages) {
                await new Promise((resolve) => setTimeout(resolve, SLOW_RESOURCE_MS));
            }
            return route.fulfill({ body: TEST_IMAGE, contentType: "image/png" });
        }
        if (type === "font") {
            return route.fulfill({ body: TEST_FONT, contentType: "font/woff2" });
        }
        // Videos and anything else: fail fast, which also exercises the library's error handling
        return route.abort();
    });

    await page.addInitScript((styleSelectors: readonly string[]) => {
        if (window === window.top) {
            window.__printSnapshots = [];
            window.__topLevelPrintCalls = 0;
            window.print = () => {
                window.__topLevelPrintCalls = (window.__topLevelPrintCalls ?? 0) + 1;
            };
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
                };
            };

            const styles: PrintSnapshot["styles"] = {};
            for (const selector of styleSelectors) {
                const el = pick(selector);
                styles[selector] = el ? styleOf(el) : null;
            }

            const shadowRoots = Array.from(doc.querySelectorAll("*"))
                .map((el) => el.shadowRoot)
                .filter((root): root is ShadowRoot => !!root);
            const frameElement = window.frameElement;

            const snapshot: PrintSnapshot = {
                printedAt: top.performance.now(),
                iframe: {
                    width: frameElement?.getAttribute("width") ?? null,
                    height: frameElement?.getAttribute("height") ?? null,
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
                fonts: Array.from(doc.fonts).map((font) => ({
                    family: font.family.replace(/["']/g, ""),
                    style: font.style,
                    weight: font.weight,
                    status: font.status,
                })),
                headLinks: Array.from(doc.head.querySelectorAll("link")).map((link) => ({
                    href: link.getAttribute("href"),
                    rel: link.rel,
                    hasSheet: !!link.sheet,
                })),
                shadowRootTexts: shadowRoots.map((root) => root.textContent ?? ""),
                shadowContentStyles: shadowRoots
                    .map((root) => root.querySelector(".shadow-content"))
                    .filter((el): el is Element => !!el)
                    .map(styleOf),
                hasDefaultPageStyle: Array.from(doc.head.querySelectorAll("style")).some((style) =>
                    (style.textContent ?? "").includes("print-color-adjust"),
                ),
            };

            (top as Window).__printSnapshots!.push(snapshot);
        };
    }, STYLE_SELECTORS);
}

/** Waits until the library has called the print iframe's `print()` `count` times */
export async function waitForPrints(page: Page, count: number): Promise<PrintSnapshot[]> {
    await expect
        .poll(() => page.evaluate(() => window.__printSnapshots?.length ?? 0), { timeout: 15_000 })
        .toBe(count);
    return page.evaluate(() => window.__printSnapshots!);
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
