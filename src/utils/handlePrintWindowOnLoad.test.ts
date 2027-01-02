import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";

import { DEFAULT_PRINT_WINDOW_ID } from "../consts";
import type { UseReactToPrintOptions } from "../types/UseReactToPrintOptions";
import { getPrintData } from "./getPrintData";
import { handlePrintWindowOnLoad } from "./handlePrintWindowOnLoad";
import type { HandlePrintWindowOnLoadData } from "./handlePrintWindowOnLoad";
import { startPrint } from "./startPrint";

vi.mock("./startPrint", () => ({ startPrint: vi.fn() }));

const startPrintMock = vi.mocked(startPrint);

/**
 * jsdom never fetches subresources, so `new Image()` never fires `load`/`error`. Replace it with a
 * fake that records each instance so tests can settle image loads explicitly and deterministically.
 */
class FakeImage {
    static instances: FakeImage[] = [];
    onload: (() => void) | null = null;
    onerror: OnErrorEventHandler = null;
    src = "";

    constructor() {
        FakeImage.instances.push(this);
    }

    static bySrc(src: string): FakeImage {
        const found = FakeImage.instances.find((img) => img.src === src);
        if (!found) {
            throw new Error(`No Image was created for src "${src}"`);
        }
        return found;
    }
}

/** Mounts an iframe like `appendPrintWindow` does. jsdom gives it a real (about:blank) document. */
function mountIframe(): HTMLIFrameElement {
    const iframe = document.createElement("iframe");
    iframe.id = DEFAULT_PRINT_WINDOW_ID;
    document.body.appendChild(iframe);
    return iframe;
}

function makeContent(html: string): HTMLDivElement {
    const node = document.createElement("div");
    node.innerHTML = html;
    document.body.appendChild(node);
    return node;
}

/** Builds the data exactly as production does, via `getPrintData`. */
function makeData(contentNode: Element, options: UseReactToPrintOptions = {}): HandlePrintWindowOnLoadData {
    const data = getPrintData(undefined, { ...options, contentRef: { current: contentNode } });
    if (!data) {
        throw new Error("getPrintData returned nothing");
    }
    return data;
}

/** Mounts an iframe, builds data from `html`, and runs the handler. */
function run(html: string, options: UseReactToPrintOptions = {}) {
    const content = makeContent(html);
    const iframe = mountIframe();
    const data = makeData(content, options);
    handlePrintWindowOnLoad(iframe, data, options);
    const domDoc = iframe.contentDocument!;
    return { content, iframe, data, domDoc };
}

function dispatch(target: Element, type: string) {
    const EventCtor = target.ownerDocument.defaultView!.Event;
    target.dispatchEvent(new EventCtor(type));
}

function addHeadElement(html: string): Element {
    const template = document.createElement("template");
    template.innerHTML = html;
    const el = template.content.firstElementChild!;
    document.head.appendChild(el);
    return el;
}

/** First message of the first logged call, for asserting on the human-readable text. */
function firstMessage(spy: MockInstance, call = 0): string {
    return String((spy.mock.calls[call][0] as unknown[])[0]);
}

describe("handlePrintWindowOnLoad", () => {
    let errorSpy: MockInstance;
    let warnSpy: MockInstance;
    let debugSpy: MockInstance;

    beforeEach(() => {
        startPrintMock.mockClear();
        FakeImage.instances = [];
        vi.stubGlobal("Image", FakeImage);
        document.head.innerHTML = "";
        document.body.innerHTML = "";
        errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        debugSpy = vi.spyOn(console, "debug").mockImplementation(() => undefined);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        document.head.innerHTML = "";
        document.body.innerHTML = "";
    });

    describe("basics", () => {
        it("starts printing immediately, with the iframe and options, when there are no resources", () => {
            const options: UseReactToPrintOptions = { documentTitle: "x" };
            const { iframe } = run("<p>hello</p>", options);

            expect(startPrintMock).toHaveBeenCalledExactlyOnceWith(iframe, options);
            expect(errorSpy).not.toHaveBeenCalled();
            expect(warnSpy).not.toHaveBeenCalled();
        });

        it("appends the cloned content (not the original) to the iframe body", () => {
            const { content, data, domDoc } = run("<p id='para'>hello</p>");

            expect(domDoc.body.firstChild).toBe(data.clonedContentNode);
            expect(domDoc.body.querySelector("#para")?.textContent).toBe("hello");
            // The original stays in the host document
            expect(content.isConnected).toBe(true);
            expect(content.ownerDocument).toBe(document);
        });

        it("nulls out the iframe onload handler so it only runs once", () => {
            const content = makeContent("<p>hi</p>");
            const iframe = mountIframe();
            const onload = vi.fn();
            iframe.onload = onload;

            handlePrintWindowOnLoad(iframe, makeData(content), {});

            expect(iframe.onload).toBeNull();
        });

        it("still calls startPrint for zero resources when the iframe has no document", () => {
            // A detached iframe has neither contentDocument nor contentWindow
            const iframe = document.createElement("iframe");
            const content = makeContent("<p>hi</p>");

            handlePrintWindowOnLoad(iframe, makeData(content), {});

            expect(startPrintMock).toHaveBeenCalledExactlyOnceWith(iframe, {});
        });
    });

    describe("page style", () => {
        it("injects the default page style as the first <style> in the iframe head", () => {
            const { domDoc } = run("<p>hi</p>");

            const styles = domDoc.head.querySelectorAll("style");
            expect(styles).toHaveLength(1);
            const css = styles[0].textContent;
            expect(css).toContain("@page");
            expect(css).toContain("margin: 0;");
            expect(css).toContain("print-color-adjust: exact;");
            expect(css).toContain("-webkit-print-color-adjust: exact;");
        });

        it("uses a custom pageStyle verbatim instead of the default", () => {
            const pageStyle = "@page { size: A4 landscape; }";
            const { domDoc } = run("<p>hi</p>", { pageStyle });

            const styles = domDoc.head.querySelectorAll("style");
            expect(styles).toHaveLength(1);
            expect(styles[0].textContent).toBe(pageStyle);
        });

        it("treats an empty-string pageStyle as an explicit override (no default styles)", () => {
            const { domDoc } = run("<p>hi</p>", { pageStyle: "" });

            const styles = domDoc.head.querySelectorAll("style");
            expect(styles).toHaveLength(1);
            expect(styles[0].textContent).toBe("");
        });
    });

    describe("nonce", () => {
        it("sets the nonce on the page style, the iframe head, copied <style>s and copied <link>s", () => {
            addHeadElement("<style>p { color: blue; }</style>");
            addHeadElement("<link rel='stylesheet' href='https://example.com/a.css'>");

            const { domDoc } = run("<p>hi</p>", { nonce: "abc123" });

            expect(domDoc.head.getAttribute("nonce")).toBe("abc123");
            const styles = domDoc.head.querySelectorAll("style");
            expect(styles).toHaveLength(2);
            styles.forEach((style) => {
                expect(style.getAttribute("nonce")).toBe("abc123");
            });
            const link = domDoc.head.querySelector("link");
            expect(link?.getAttribute("nonce")).toBe("abc123");
        });

        it("does not set any nonce attributes when nonce is unset", () => {
            addHeadElement("<style>p { color: blue; }</style>");

            const { domDoc } = run("<p>hi</p>");

            expect(domDoc.head.hasAttribute("nonce")).toBe(false);
            expect(domDoc.querySelectorAll("[nonce]")).toHaveLength(0);
        });
    });

    describe("bodyClass", () => {
        it("adds a single class to the iframe body", () => {
            const { domDoc } = run("<p>hi</p>", { bodyClass: "printing" });
            expect(Array.from(domDoc.body.classList)).toEqual(["printing"]);
        });

        it("adds multiple space-separated classes", () => {
            const { domDoc } = run("<p>hi</p>", { bodyClass: "a b c" });
            expect(Array.from(domDoc.body.classList)).toEqual(["a", "b", "c"]);
        });

        it("adds no classes when bodyClass is unset", () => {
            const { domDoc } = run("<p>hi</p>");
            expect(domDoc.body.classList).toHaveLength(0);
        });

        it.each([
            ["repeated spaces", "a  b"],
            ["a trailing space", "a b "],
            ["a leading space", " a b"],
            ["tabs and newlines", "a\tb\n"],
            ["mixed whitespace", "  a \t\n b  "],
        ])("tolerates %s, adding each class and still printing", (_label, bodyClass) => {
            const { domDoc, iframe } = run("<p>hi</p>", { bodyClass });
            expect(Array.from(domDoc.body.classList)).toEqual(["a", "b"]);
            expect(startPrintMock).toHaveBeenCalledExactlyOnceWith(iframe, { bodyClass });
        });

        it.each([
            ["empty", ""],
            ["all whitespace", " \t\n "],
        ])("adds no classes and still prints when bodyClass is %s", (_label, bodyClass) => {
            const { domDoc, iframe } = run("<p>hi</p>", { bodyClass });
            expect(domDoc.body.classList).toHaveLength(0);
            expect(startPrintMock).toHaveBeenCalledExactlyOnceWith(iframe, { bodyClass });
        });
    });

    describe("global <style> tags", () => {
        it("copies <style> rules into the iframe head with a react-to-print-N id", () => {
            addHeadElement("<style>p { color: blue; }</style>");
            addHeadElement("<style>h1 { font-size: 2em; } .x { margin: 0px; }</style>");

            const { domDoc } = run("<p>hi</p>");

            // The page style comes first, followed by the copies in document order
            const styles = domDoc.head.querySelectorAll("style");
            expect(styles).toHaveLength(3);
            expect(styles[1].id).toBe("react-to-print-0");
            expect(styles[1].textContent).toBe("p { color: blue; }\r\n");
            expect(styles[2].id).toBe("react-to-print-1");
            expect(styles[2].textContent).toBe("h1 { font-size: 2em; }\r\n.x { margin: 0px; }\r\n");
        });

        it("numbers ids by position among all style and stylesheet-link nodes", () => {
            addHeadElement("<link rel='stylesheet' href='https://example.com/a.css'>");
            addHeadElement("<style>p { color: blue; }</style>");

            const { domDoc } = run("<p>hi</p>");

            expect(domDoc.getElementById("react-to-print-1")?.tagName).toBe("STYLE");
            expect(domDoc.getElementById("react-to-print-0")).toBeNull();
        });

        it("also copies <style> tags that live in the body", () => {
            const bodyStyle = document.createElement("style");
            bodyStyle.textContent = "span { color: red; }";
            document.body.appendChild(bodyStyle);

            const { domDoc } = run("<p>hi</p>");

            expect(domDoc.getElementById("react-to-print-0")?.textContent).toBe("span { color: red; }\r\n");
        });

        it("warns and inserts an empty <style> when a sheet's rules cannot be read", () => {
            const style = addHeadElement("<style>p { color: blue; }</style>") as HTMLStyleElement;
            // Simulate a cross-origin sheet, whose `cssRules` throws a SecurityError
            Object.defineProperty(style.sheet!, "cssRules", {
                get() {
                    throw new Error("SecurityError: cannot access rules");
                },
            });

            const { domDoc } = run("<p>hi</p>");

            expect(warnSpy).toHaveBeenCalledOnce();
            expect(firstMessage(warnSpy)).toContain("A stylesheet could not be accessed");
            const messages = warnSpy.mock.calls[0][0] as unknown[];
            expect(messages[1]).toBe(style);
            expect(messages[2]).toBe("Original error: SecurityError: cannot access rules");
            const copied = domDoc.getElementById("react-to-print-0");
            expect(copied?.tagName).toBe("STYLE");
            expect(copied?.textContent).toBe("");
            expect(startPrintMock).toHaveBeenCalledOnce();
        });

        it("does not warn about an unreadable sheet when suppressErrors is set", () => {
            const style = addHeadElement("<style>p { color: blue; }</style>") as HTMLStyleElement;
            Object.defineProperty(style.sheet!, "cssRules", {
                get() {
                    throw new Error("SecurityError: cannot access rules");
                },
            });

            run("<p>hi</p>", { suppressErrors: true });

            expect(warnSpy).not.toHaveBeenCalled();
            expect(startPrintMock).toHaveBeenCalledOnce();
        });

        it("copies nothing when ignoreGlobalStyles is set", () => {
            addHeadElement("<style>p { color: blue; }</style>");
            addHeadElement("<link rel='stylesheet' href='https://example.com/a.css'>");

            const { domDoc } = run("<p>hi</p>", { ignoreGlobalStyles: true });

            // Only the page style
            expect(domDoc.head.children).toHaveLength(1);
            expect(domDoc.head.children[0].tagName).toBe("STYLE");
            expect(domDoc.getElementById("react-to-print-0")).toBeNull();
            // The link is not counted as a resource either, so printing starts right away
            expect(startPrintMock).toHaveBeenCalledOnce();
        });
    });

    describe("global <link> stylesheets", () => {
        it("recreates the link in the iframe head with every attribute copied", () => {
            addHeadElement(
                "<link rel='stylesheet' href='https://example.com/a.css' media='print' crossorigin='anonymous' data-foo='bar'>",
            );

            const { domDoc } = run("<p>hi</p>");

            const links = domDoc.head.querySelectorAll("link");
            expect(links).toHaveLength(1);
            const link = links[0];
            expect(link.ownerDocument).toBe(domDoc);
            expect(link.getAttribute("rel")).toBe("stylesheet");
            expect(link.getAttribute("href")).toBe("https://example.com/a.css");
            expect(link.getAttribute("media")).toBe("print");
            expect(link.getAttribute("crossorigin")).toBe("anonymous");
            expect(link.getAttribute("data-foo")).toBe("bar");
            expect(link.attributes).toHaveLength(5);
        });

        it("also recreates <link as='style'> preloads", () => {
            addHeadElement("<link rel='preload' as='style' href='https://example.com/p.css'>");

            const { domDoc } = run("<p>hi</p>");

            const link = domDoc.head.querySelector("link");
            expect(link?.getAttribute("rel")).toBe("preload");
            expect(link?.getAttribute("as")).toBe("style");
        });

        it("waits for the link to load before printing", () => {
            addHeadElement("<link rel='stylesheet' href='https://example.com/a.css'>");

            const { domDoc, iframe } = run("<p>hi</p>");
            expect(startPrintMock).not.toHaveBeenCalled();

            dispatch(domDoc.head.querySelector("link")!, "load");

            expect(startPrintMock).toHaveBeenCalledExactlyOnceWith(iframe, {});
            expect(errorSpy).not.toHaveBeenCalled();
        });

        it("logs but still prints when the link fails to load", () => {
            addHeadElement("<link rel='stylesheet' href='https://example.com/missing.css'>");

            const { domDoc } = run("<p>hi</p>");
            const link = domDoc.head.querySelector("link")!;
            dispatch(link, "error");

            expect(errorSpy).toHaveBeenCalledExactlyOnceWith([
                expect.stringContaining("was unable to load a resource"),
                "Failed to load",
                link,
            ]);
            expect(startPrintMock).toHaveBeenCalledOnce();
        });

        it("skips disabled links with a warning, counting them as loaded", () => {
            addHeadElement("<link rel='stylesheet' href='https://example.com/a.css' disabled>");

            const { domDoc } = run("<p>hi</p>");

            expect(domDoc.head.querySelector("link")).toBeNull();
            expect(warnSpy).toHaveBeenCalledOnce();
            expect(firstMessage(warnSpy)).toContain("`disabled` attribute");
            expect(startPrintMock).toHaveBeenCalledOnce();
        });

        it("does not warn about a disabled link when suppressErrors is set", () => {
            addHeadElement("<link rel='stylesheet' href='https://example.com/a.css' disabled>");

            run("<p>hi</p>", { suppressErrors: true });

            expect(warnSpy).not.toHaveBeenCalled();
            expect(startPrintMock).toHaveBeenCalledOnce();
        });

        it.each([
            ["an empty href", "<link rel='stylesheet' href=''>"],
            ["no href", "<link rel='stylesheet'>"],
        ])("skips links with %s, with a warning, counting them as loaded", (_label, html) => {
            addHeadElement(html);

            const { domDoc } = run("<p>hi</p>");

            expect(domDoc.head.querySelector("link")).toBeNull();
            expect(warnSpy).toHaveBeenCalledOnce();
            expect(firstMessage(warnSpy)).toContain("empty `href` attribute");
            expect(startPrintMock).toHaveBeenCalledOnce();
        });

        it.each([
            ["an empty href", "<link rel='stylesheet' href=''>"],
            ["no href", "<link rel='stylesheet'>"],
        ])("does not warn about a link with %s when suppressErrors is set", (_label, html) => {
            addHeadElement(html);

            run("<p>hi</p>", { suppressErrors: true });

            expect(warnSpy).not.toHaveBeenCalled();
            expect(startPrintMock).toHaveBeenCalledOnce();
        });

        it("ignores non-stylesheet links entirely", () => {
            addHeadElement("<link rel='icon' href='https://example.com/favicon.ico'>");

            const { domDoc } = run("<p>hi</p>");

            expect(domDoc.head.querySelector("link")).toBeNull();
            expect(startPrintMock).toHaveBeenCalledOnce();
        });
    });

    describe("images", () => {
        it("pre-loads each image and prints only once all have loaded", () => {
            const { iframe } = run("<img src='https://example.com/a.png'><img src='https://example.com/b.png'>");

            expect(FakeImage.instances.map((img) => img.src)).toEqual([
                "https://example.com/a.png",
                "https://example.com/b.png",
            ]);
            expect(startPrintMock).not.toHaveBeenCalled();

            FakeImage.bySrc("https://example.com/b.png").onload!();
            expect(startPrintMock).not.toHaveBeenCalled();

            FakeImage.bySrc("https://example.com/a.png").onload!();
            expect(startPrintMock).toHaveBeenCalledExactlyOnceWith(iframe, {});
            expect(errorSpy).not.toHaveBeenCalled();
        });

        it("logs and continues when an image fails to load", () => {
            const { domDoc } = run("<img src='https://example.com/broken.png'>");

            // Browsers call an image's `onerror` with just an Event
            FakeImage.bySrc("https://example.com/broken.png").onerror!(new Event("error"));

            expect(errorSpy).toHaveBeenCalledExactlyOnceWith([
                expect.stringContaining("was unable to load a resource"),
                "Error loading <img>",
                domDoc.querySelector("img"),
            ]);
            expect(startPrintMock).toHaveBeenCalledOnce();
        });

        it("marks an image with an empty src as errored without trying to load it", () => {
            run("<img src=''>");

            expect(FakeImage.instances).toHaveLength(0);
            expect(errorSpy).toHaveBeenCalledOnce();
            expect(errorSpy.mock.calls[0][0]).toContain('Found an <img> tag with an empty "src" attribute. This prevents pre-loading it.');
            expect(startPrintMock).toHaveBeenCalledOnce();
        });

        it("ignores a duplicate load event for the same image (does not double count)", () => {
            run("<img src='https://example.com/a.png'><img src='https://example.com/b.png'>");

            const a = FakeImage.bySrc("https://example.com/a.png");
            a.onload!();
            a.onload!();

            expect(startPrintMock).not.toHaveBeenCalled();
            expect(debugSpy).toHaveBeenCalledOnce();
            expect(firstMessage(debugSpy)).toContain("already been handled");

            FakeImage.bySrc("https://example.com/b.png").onload!();
            expect(startPrintMock).toHaveBeenCalledOnce();
        });
    });

    describe("videos", () => {
        // Each video that is waited for starts a load timeout. Fake timers keep it from firing in a
        // later test
        beforeEach(() => {
            vi.useFakeTimers();
        });

        afterEach(() => {
            vi.useRealTimers();
        });

        it("hints preload=auto and pre-loads the poster image when present", () => {
            const { domDoc } = run("<video src='https://example.com/v.mp4' poster='https://example.com/poster.png'></video>");

            const video = domDoc.querySelector("video")!;
            expect(video.preload).toBe("auto");
            expect(startPrintMock).not.toHaveBeenCalled();

            FakeImage.bySrc("https://example.com/poster.png").onload!();
            expect(startPrintMock).toHaveBeenCalledOnce();
        });

        it("logs but still prints when the poster fails to load", () => {
            run("<video poster='https://example.com/poster.png'></video>");

            FakeImage.bySrc("https://example.com/poster.png").onerror!(new Event("error"));

            expect(errorSpy).toHaveBeenCalledExactlyOnceWith([
                expect.stringContaining("was unable to load a resource"),
                "Error loading video poster",
                "https://example.com/poster.png",
                "for video",
                expect.any(HTMLVideoElement),
            ]);
            expect(startPrintMock).toHaveBeenCalledOnce();
        });

        it("waits for loadeddata on a video with a src", () => {
            const { domDoc } = run("<video src='https://example.com/v.mp4'></video>");
            expect(startPrintMock).not.toHaveBeenCalled();

            dispatch(domDoc.querySelector("video")!, "loadeddata");

            expect(startPrintMock).toHaveBeenCalledOnce();
            expect(errorSpy).not.toHaveBeenCalled();
        });

        it.each(["error", "stalled"])("treats a video %s event as a handled (errored) resource", (eventType) => {
            const { domDoc } = run("<video src='https://example.com/v.mp4'></video>");

            dispatch(domDoc.querySelector("video")!, eventType);

            expect(errorSpy).toHaveBeenCalledOnce();
            expect(startPrintMock).toHaveBeenCalledOnce();
        });

        it("logs the video's MediaError when its error event fires", () => {
            const { domDoc } = run("<video src='https://example.com/v.mp4'></video>");
            const video = domDoc.querySelector("video")!;
            const mediaError = { code: 4, message: "" };
            Object.defineProperty(video, "error", { value: mediaError });

            dispatch(video, "error");

            expect(errorSpy).toHaveBeenCalledOnce();
            expect(errorSpy.mock.calls[0][0]).toEqual([
                expect.stringContaining("was unable to load a resource"),
                "Error loading video",
                video,
                "Error",
                mediaError,
            ]);
        });

        it("counts a video that already has a frame loaded (readyState >= 2) immediately", () => {
            const content = makeContent("<video src='https://example.com/v.mp4'></video>");
            const iframe = mountIframe();
            const data = makeData(content);
            Object.defineProperty(data.clonedVideoNodes[0], "readyState", { value: 2 });

            handlePrintWindowOnLoad(iframe, data, {});

            expect(startPrintMock).toHaveBeenCalledOnce();
            expect(errorSpy).not.toHaveBeenCalled();
        });

        it("counts a video whose loading already failed, with its error logged, instead of waiting for an event", () => {
            // The clone starts loading when it is created, so its load can fail, and fire `error`,
            // before the print iframe's onload attaches any listeners
            const content = makeContent("<video src='https://example.com/v.mp4'></video>");
            const iframe = mountIframe();
            const data = makeData(content);
            const mediaError = { code: 4, message: "" };
            Object.defineProperty(data.clonedVideoNodes[0], "error", { value: mediaError });

            handlePrintWindowOnLoad(iframe, data, {});

            expect(startPrintMock).toHaveBeenCalledOnce();
            expect(errorSpy).toHaveBeenCalledOnce();
            expect(errorSpy.mock.calls[0][0]).toContain("Error loading video");
            expect(errorSpy.mock.calls[0][0]).toContain(mediaError);
        });

        it.each([
            ["stalled then loadeddata", ["stalled", "loadeddata"]],
            ["stalled twice", ["stalled", "stalled"]],
            ["error then stalled", ["error", "stalled"]],
            ["loadeddata then stalled", ["loadeddata", "stalled"]],
        ])("counts a video only once when it fires %s, so a slow image is still waited for", (_label, events) => {
            const { domDoc, data, iframe } = run(
                "<img src='https://example.com/slow.png'><video src='https://example.com/v.mp4'></video>",
            );
            expect(data.numResourcesToLoad).toBe(2);
            const video = domDoc.querySelector("video")!;

            events.forEach((eventType) => {
                dispatch(video, eventType);
            });
            expect(startPrintMock).not.toHaveBeenCalled();

            FakeImage.bySrc("https://example.com/slow.png").onload!();
            expect(startPrintMock).toHaveBeenCalledExactlyOnceWith(iframe, {});
        });

        it("lets the first event settle a video: a stall after loadeddata is ignored, not logged as an error", () => {
            const { domDoc } = run("<img src='https://example.com/slow.png'><video src='https://example.com/v.mp4'></video>");
            const video = domDoc.querySelector("video")!;

            dispatch(video, "loadeddata");
            dispatch(video, "stalled");

            expect(errorSpy).not.toHaveBeenCalled();
            expect(debugSpy).toHaveBeenCalledOnce();
            expect(firstMessage(debugSpy)).toContain("already been handled");
        });

        it("logs a stalled video's error only once, even if it stalls again and then loads", () => {
            const { domDoc } = run("<img src='https://example.com/slow.png'><video src='https://example.com/v.mp4'></video>");
            const video = domDoc.querySelector("video")!;

            dispatch(video, "stalled");
            dispatch(video, "stalled");
            dispatch(video, "loadeddata");

            expect(errorSpy).toHaveBeenCalledOnce();
            expect(errorSpy.mock.calls[0][0]).toContain("Loading video stalled, skipping");
        });

        it.each([
            ["no src and no poster", "<video></video>", "Error loading video, it has no `src` attribute and no `<source>` child with a `src`"],
            ["only <source> children without a src", "<video><source><source src=''></video>", "Error loading video, it has no `src` attribute and no `<source>` child with a `src`"],
            ["an empty src", "<video src=''></video>", "Error loading video, its `src` attribute is empty"],
            // The browser uses the empty `src`, and ignores the `<source>`
            ["an empty src and a <source> child", "<video src=''><source src='https://example.com/a.webm'></video>", "Error loading video, its `src` attribute is empty"],
        ])("marks a video with %s as errored", (_label, html, message) => {
            run(html);

            expect(errorSpy).toHaveBeenCalledOnce();
            expect(errorSpy.mock.calls[0][0]).toContain(message);
            expect(startPrintMock).toHaveBeenCalledOnce();
        });

        describe("with <source> children", () => {
            const SOURCES_HTML = "<video><source src='https://example.com/a.webm'><source src='https://example.com/b.mp4'></video>";

            it("waits for loadeddata", () => {
                const { domDoc } = run(SOURCES_HTML);
                expect(startPrintMock).not.toHaveBeenCalled();

                dispatch(domDoc.querySelector("video")!, "loadeddata");

                expect(startPrintMock).toHaveBeenCalledOnce();
                expect(errorSpy).not.toHaveBeenCalled();
            });

            it("keeps waiting when a <source> other than the last fails, as the browser tries the next one", () => {
                const { domDoc } = run(SOURCES_HTML);

                dispatch(domDoc.querySelectorAll("source")[0], "error");

                expect(startPrintMock).not.toHaveBeenCalled();
                expect(errorSpy).not.toHaveBeenCalled();
            });

            it("logs and prints when the last <source> fails, which fires no event on the video", () => {
                const { domDoc } = run(SOURCES_HTML);
                const video = domDoc.querySelector("video")!;

                dispatch(domDoc.querySelectorAll("source")[0], "error");
                dispatch(domDoc.querySelectorAll("source")[1], "error");

                expect(startPrintMock).toHaveBeenCalledOnce();
                expect(errorSpy).toHaveBeenCalledOnce();
                expect(errorSpy.mock.calls[0][0]).toEqual([
                    expect.stringContaining("was unable to load a resource"),
                    "Error loading video, none of its `<source>` children could be loaded",
                    video,
                ]);
            });

            it("listens on the last <source> even when it has no src, since the browser fires error on it too", () => {
                const { domDoc } = run("<video><source src='https://example.com/a.webm'><source></video>");

                dispatch(domDoc.querySelectorAll("source")[1], "error");

                expect(startPrintMock).toHaveBeenCalledOnce();
                expect(errorSpy.mock.calls[0][0]).toContain("Error loading video, none of its `<source>` children could be loaded");
            });

            it("counts a video whose last <source> failed before the print iframe loaded, instead of waiting for an event", () => {
                const content = makeContent(SOURCES_HTML);
                const iframe = mountIframe();
                const data = makeData(content);
                // The clone tries its sources as soon as it is created, before any listener here
                dispatch(data.clonedVideoNodes[0].querySelectorAll("source")[1], "error");

                handlePrintWindowOnLoad(iframe, data, {});

                expect(startPrintMock).toHaveBeenCalledOnce();
                expect(errorSpy).toHaveBeenCalledOnce();
                expect(errorSpy.mock.calls[0][0]).toContain("Error loading video, none of its `<source>` children could be loaded");
            });

            it("still waits when only a <source> other than the last failed before the print iframe loaded", () => {
                const content = makeContent(SOURCES_HTML);
                const iframe = mountIframe();
                const data = makeData(content);
                dispatch(data.clonedVideoNodes[0].querySelectorAll("source")[0], "error");

                handlePrintWindowOnLoad(iframe, data, {});

                expect(startPrintMock).not.toHaveBeenCalled();
                expect(errorSpy).not.toHaveBeenCalled();
            });

            it("ignores <source> children when the video has a src attribute, as the browser does", () => {
                const { domDoc } = run("<video src='https://example.com/v.mp4'><source src='https://example.com/a.webm'></video>");

                dispatch(domDoc.querySelector("source")!, "error");
                expect(startPrintMock).not.toHaveBeenCalled();

                dispatch(domDoc.querySelector("video")!, "loadeddata");
                expect(startPrintMock).toHaveBeenCalledOnce();
                expect(errorSpy).not.toHaveBeenCalled();
            });
        });

        describe("load timeout", () => {
            const TIMEOUT_MESSAGE = "Loading video timed out, it had not loaded after 5 seconds";

            it("prints without a video that fires no event within 5 seconds, and logs it", () => {
                const { domDoc } = run("<video src='https://example.com/v.mp4'></video>");

                vi.advanceTimersByTime(4999);
                expect(startPrintMock).not.toHaveBeenCalled();

                vi.advanceTimersByTime(1);
                expect(startPrintMock).toHaveBeenCalledOnce();
                expect(errorSpy).toHaveBeenCalledExactlyOnceWith([
                    '"react-to-print" was unable to load a resource but will continue attempting to print the page',
                    TIMEOUT_MESSAGE,
                    domDoc.querySelector("video"),
                ]);
            });

            it("also times out a video whose sources are <source> children", () => {
                run("<video><source src='https://example.com/a.webm'><source src='https://example.com/b.webm'></video>");

                vi.advanceTimersByTime(5000);

                expect(startPrintMock).toHaveBeenCalledOnce();
                expect(firstMessage(errorSpy)).toContain("was unable to load a resource");
                expect((errorSpy.mock.calls[0][0] as unknown[])[1]).toBe(TIMEOUT_MESSAGE);
            });

            it("times out every video at once, so several videos delay printing by at most 5 seconds", () => {
                run("<video src='https://example.com/a.mp4'></video><video src='https://example.com/b.mp4'></video>");

                vi.advanceTimersByTime(5000);

                expect(startPrintMock).toHaveBeenCalledOnce();
                expect(errorSpy).toHaveBeenCalledTimes(2);
            });

            it.each([
                ["loadeddata", (video: HTMLVideoElement) => { dispatch(video, "loadeddata"); }],
                ["error", (video: HTMLVideoElement) => { dispatch(video, "error"); }],
                ["stalled", (video: HTMLVideoElement) => { dispatch(video, "stalled"); }],
                ["error on its last <source>", (video: HTMLVideoElement) => { dispatch(video.querySelector("source")!, "error"); }],
            ])("cancels the timeout when the video settles with %s", (_label, settle) => {
                const { domDoc } = run("<video><source src='https://example.com/a.webm'></video>");
                settle(domDoc.querySelector("video")!);
                const errorCalls = errorSpy.mock.calls.length;

                vi.advanceTimersByTime(5000);

                expect(startPrintMock).toHaveBeenCalledOnce();
                expect(errorSpy).toHaveBeenCalledTimes(errorCalls);
                // The timeout did not fire into the already-settled video
                expect(debugSpy).not.toHaveBeenCalled();
            });

            it("ignores an event that arrives after the timeout", () => {
                const { domDoc } = run("<video src='https://example.com/v.mp4'></video>");
                vi.advanceTimersByTime(5000);

                dispatch(domDoc.querySelector("video")!, "loadeddata");

                expect(startPrintMock).toHaveBeenCalledOnce();
                expect(errorSpy).toHaveBeenCalledOnce();
            });

            it("still waits for another resource after a video times out", () => {
                const { domDoc } = run("<img src='https://example.com/slow.png'><video src='https://example.com/v.mp4'></video>");
                vi.advanceTimersByTime(5000);
                dispatch(domDoc.querySelector("video")!, "loadeddata");
                expect(startPrintMock).not.toHaveBeenCalled();

                FakeImage.bySrc("https://example.com/slow.png").onload!();

                expect(startPrintMock).toHaveBeenCalledOnce();
            });

            it("does nothing when the print iframe was removed before the timeout, for example by a newer print", () => {
                const { iframe } = run("<video src='https://example.com/v.mp4'></video>");
                iframe.remove();

                vi.advanceTimersByTime(5000);

                expect(startPrintMock).not.toHaveBeenCalled();
                expect(errorSpy).not.toHaveBeenCalled();
            });

            // A timeout firing for an already-counted video would only log the duplicate at debug
            // level, so these also check that nothing is logged there
            it.each([
                ["has already loaded a frame", (video: HTMLVideoElement) => {
                    Object.defineProperty(video, "readyState", { value: 2 });
                }, []],
                ["has already failed", (video: HTMLVideoElement) => {
                    Object.defineProperty(video, "error", { value: { code: 4, message: "failed" } });
                }, ["Error loading video"]],
                ["had every <source> fail before the print iframe loaded", (video: HTMLVideoElement) => {
                    dispatch(video.querySelector("source")!, "error");
                }, ["Error loading video, none of its `<source>` children could be loaded"]],
            ])("does not time out a video that %s", (_label, settleEarly, expectedMessages) => {
                const content = makeContent("<img src='https://example.com/slow.png'><video><source src='https://example.com/a.webm'></video>");
                const iframe = mountIframe();
                const data = makeData(content);
                settleEarly(data.clonedVideoNodes[0]);
                handlePrintWindowOnLoad(iframe, data, {});

                vi.advanceTimersByTime(5000);

                expect(errorSpy.mock.calls.map((call) => (call[0] as unknown[])[1])).toEqual(expectedMessages);
                expect(debugSpy).not.toHaveBeenCalled();
            });

            it("does not log a timed-out video when suppressErrors is set, and still prints", () => {
                run("<video src='https://example.com/v.mp4'></video>", { suppressErrors: true });

                vi.advanceTimersByTime(5000);

                expect(startPrintMock).toHaveBeenCalledOnce();
                expect(errorSpy).not.toHaveBeenCalled();
            });

            it("does not time out a video with a poster, or one without a source", () => {
                run("<video poster='https://example.com/poster.png'></video><video src=''></video>");
                errorSpy.mockClear();

                vi.advanceTimersByTime(10_000);

                // Still waiting for the poster, which the timeout does not cover
                expect(startPrintMock).not.toHaveBeenCalled();
                expect(errorSpy).not.toHaveBeenCalled();
                expect(debugSpy).not.toHaveBeenCalled();
            });
        });
    });

    describe("resource accounting", () => {
        it("starts printing exactly once, only after every kind of resource has settled", () => {
            addHeadElement("<link rel='stylesheet' href='https://example.com/a.css'>");
            const { domDoc, data } = run(
                "<img src='https://example.com/a.png'><video src='https://example.com/v.mp4'></video>",
            );
            expect(data.numResourcesToLoad).toBe(3);

            dispatch(domDoc.querySelector("video")!, "loadeddata");
            expect(startPrintMock).not.toHaveBeenCalled();

            FakeImage.bySrc("https://example.com/a.png").onerror!(new Event("error"));
            expect(startPrintMock).not.toHaveBeenCalled();

            dispatch(domDoc.head.querySelector("link")!, "load");
            expect(startPrintMock).toHaveBeenCalledOnce();

            // Late/duplicate events do not trigger a second print
            dispatch(domDoc.head.querySelector("link")!, "load");
            dispatch(domDoc.querySelector("video")!, "loadeddata");
            expect(startPrintMock).toHaveBeenCalledOnce();
        });

        it("counts skipped (disabled / empty-href) links toward the total alongside pending ones", () => {
            addHeadElement("<link rel='stylesheet' href='https://example.com/a.css' disabled>");
            addHeadElement("<link rel='stylesheet' href=''>");
            addHeadElement("<link rel='stylesheet' href='https://example.com/b.css'>");

            const { domDoc, data } = run("<p>hi</p>");
            expect(data.numResourcesToLoad).toBe(3);
            expect(startPrintMock).not.toHaveBeenCalled();

            dispatch(domDoc.head.querySelector("link")!, "load");
            expect(startPrintMock).toHaveBeenCalledOnce();
        });
    });

    describe("Text node content", () => {
        it("appends a Text node to the iframe body and prints, skipping element-only steps", () => {
            const text = document.createTextNode("plain text content");
            document.body.appendChild(text);
            const iframe = mountIframe();
            const data = getPrintData(() => text, {})!;

            handlePrintWindowOnLoad(iframe, data, { copyShadowRoots: true });

            const doc = iframe.contentDocument!;
            expect(doc.body.lastChild).toBe(data.clonedContentNode);
            expect(doc.body.textContent).toBe("plain text content");
            expect(startPrintMock).toHaveBeenCalledOnce();
            expect(errorSpy).not.toHaveBeenCalled();
        });
    });

    describe("form state", () => {
        it("copies the selected value of each <select>", () => {
            const content = makeContent(
                "<select id='s1'><option value='a'>A</option><option value='b'>B</option><option value='c'>C</option></select>" +
                "<select id='s2'><option value='x'>X</option><option value='y'>Y</option></select>",
            );
            (content.querySelector("#s1") as HTMLSelectElement).value = "c";
            (content.querySelector("#s2") as HTMLSelectElement).value = "y";
            const iframe = mountIframe();
            const data = makeData(content);
            // Ensure the clone does not already reflect the selection, so the copy is what's asserted
            (data.clonedContentNode as Element).querySelectorAll("select").forEach((select) => {
                select.selectedIndex = 0;
            });

            handlePrintWindowOnLoad(iframe, data, {});

            const doc = iframe.contentDocument!;
            expect((doc.querySelector("#s1") as HTMLSelectElement).value).toBe("c");
            expect((doc.querySelector("#s2") as HTMLSelectElement).value).toBe("y");
        });

        it("copies the selected value of a <select> that is the content's root node", () => {
            const select = document.createElement("select");
            select.innerHTML = "<option value='a'>A</option><option value='b'>B</option>";
            document.body.appendChild(select);
            select.value = "b";
            const iframe = mountIframe();
            const data = makeData(select);
            (data.clonedContentNode as HTMLSelectElement).selectedIndex = 0;

            handlePrintWindowOnLoad(iframe, data, {});

            expect(iframe.contentDocument!.querySelector("select")!.value).toBe("b");
        });
    });

    describe("canvas", () => {
        it("draws each original canvas onto its cloned counterpart", () => {
            const content = makeContent("<canvas id='c1'></canvas><canvas id='c2'></canvas>");
            const iframe = mountIframe();
            const data = makeData(content);
            // jsdom has no canvas implementation; stub the 2d contexts of the clones
            const drawImages = Array.from((data.clonedContentNode as Element).querySelectorAll("canvas")).map((canvas) => {
                const drawImage = vi.fn();
                Object.defineProperty(canvas, "getContext", { value: () => ({ drawImage }) });
                return drawImage;
            });

            handlePrintWindowOnLoad(iframe, data, {});

            expect(drawImages[0]).toHaveBeenCalledExactlyOnceWith(content.querySelector("#c1"), 0, 0);
            expect(drawImages[1]).toHaveBeenCalledExactlyOnceWith(content.querySelector("#c2"), 0, 0);
        });

        it("draws a canvas that is the content's root node", () => {
            const canvas = document.createElement("canvas");
            document.body.appendChild(canvas);
            const iframe = mountIframe();
            const data = makeData(canvas);
            const drawImage = vi.fn();
            Object.defineProperty(data.clonedContentNode, "getContext", { value: () => ({ drawImage }) });

            handlePrintWindowOnLoad(iframe, data, {});

            expect(drawImage).toHaveBeenCalledExactlyOnceWith(canvas, 0, 0);
        });

        it("logs when an original canvas has no counterpart in the print document", () => {
            const content = makeContent("<canvas></canvas>");
            const iframe = mountIframe();
            const data = makeData(content);
            // Content changed between cloning and load (e.g. onBeforePrint resolved too early)
            (data.clonedContentNode as Element).querySelector("canvas")!.remove();

            handlePrintWindowOnLoad(iframe, data, {});

            expect(errorSpy).toHaveBeenCalledOnce();
            expect(firstMessage(errorSpy)).toContain("A canvas element could not be copied for printing");
            expect(startPrintMock).toHaveBeenCalledOnce();
        });
    });

    describe("fonts", () => {
        it("logs and still prints when the FontFace API is unavailable (as in jsdom)", () => {
            expect("FontFace" in window).toBe(false);
            const fonts = [
                { family: "A", source: "url(a.woff2)" },
                { family: "B", source: "url(b.woff2)" },
            ];

            const { data, iframe } = run("<p>hi</p>", { fonts });

            expect(data.numResourcesToLoad).toBe(2);
            expect(errorSpy).toHaveBeenCalledOnce();
            expect(firstMessage(errorSpy)).toContain("does not support the FontFace API");
            expect(startPrintMock).toHaveBeenCalledExactlyOnceWith(iframe, { fonts });
        });

        it("does not log the FontFace warning when suppressErrors is set", () => {
            run("<p>hi</p>", { fonts: [{ family: "A", source: "url(a.woff2)" }], suppressErrors: true });

            expect(errorSpy).not.toHaveBeenCalled();
            expect(startPrintMock).toHaveBeenCalledOnce();
        });

        describe("with the FontFace API", () => {
            interface Deferred { resolve: () => void; reject: (error: Error) => void }
            interface CreatedFont { args: unknown[]; deferred: Deferred; face: FakeFontFace }
            let created: CreatedFont[];

            /**
             * Models the CSS Font Loading spec: a FontFace that nothing on the page uses stays
             * "unloaded", and `loaded` never settles, until `load()` is called. `load()` returns
             * the same promise as `loaded`. Tests settle a started load via `deferred`.
             */
            class FakeFontFace {
                status = "unloaded";
                loaded: Promise<void>;
                load: () => Promise<void>;
                constructor(...args: unknown[]) {
                    let settle!: Deferred;
                    this.loaded = new Promise<void>((resolve, reject) => {
                        settle = { resolve, reject };
                    });
                    this.load = vi.fn(() => {
                        this.status = "loading";
                        return this.loaded;
                    });
                    // Settling is ignored until loading has started, as no element uses the font
                    const deferred: Deferred = {
                        resolve: () => {
                            if (this.status === "loading") {
                                settle.resolve();
                            }
                        },
                        reject: (error) => {
                            if (this.status === "loading") {
                                settle.reject(error);
                            }
                        },
                    };
                    created.push({ args, deferred, face: this });
                }
            }

            let add: ReturnType<typeof vi.fn>;

            /** Runs the handler against an iframe that supports the FontFace API */
            function runWithFonts(fonts: NonNullable<UseReactToPrintOptions["fonts"]>) {
                const content = makeContent("<p>hi</p>");
                const iframe = mountIframe();
                add = vi.fn();
                Object.defineProperty(iframe.contentDocument!, "fonts", { value: { add }, configurable: true });
                Object.defineProperty(iframe.contentWindow!, "FontFace", { value: FakeFontFace, configurable: true });
                const options = { fonts };
                handlePrintWindowOnLoad(iframe, makeData(content, options), options);
                return { iframe, options };
            }

            beforeEach(() => {
                created = [];
                vi.stubGlobal("FontFace", FakeFontFace);
            });

            it("explicitly starts loading each font, so fonts the content does not use still print", async () => {
                // The content ("<p>hi</p>") uses neither font
                const { iframe, options } = runWithFonts([
                    { family: "Unused", source: "url(unused.woff2)" },
                    { family: "AlsoUnused", source: "url(also-unused.woff2)" },
                ]);

                created.forEach((c) => {
                    expect(c.face.load).toHaveBeenCalledOnce();
                    c.deferred.resolve();
                });
                await vi.waitFor(() => {
                    expect(startPrintMock).toHaveBeenCalledExactlyOnceWith(iframe, options);
                });
                expect(errorSpy).not.toHaveBeenCalled();
            });

            it("adds each font to the iframe's FontFaceSet and waits for them to settle", async () => {
                runWithFonts([
                    { family: "A", source: "url(a.woff2)", weight: "700", style: "italic" },
                    { family: "B", source: "url(b.woff2)" },
                ]);

                expect(created.map((c) => c.args)).toEqual([
                    ["A", "url(a.woff2)", { weight: "700", style: "italic" }],
                    ["B", "url(b.woff2)", { weight: undefined, style: undefined }],
                ]);
                expect(add.mock.calls.map((call) => call[0] as unknown)).toEqual(created.map((c) => c.face));
                expect(startPrintMock).not.toHaveBeenCalled();

                created[0].deferred.resolve();
                await Promise.resolve();
                await Promise.resolve();
                expect(startPrintMock).not.toHaveBeenCalled();

                // A failed font is logged, counted once, and does not block printing
                created[1].deferred.reject(new Error("bad font"));
                await vi.waitFor(() => {
                    expect(startPrintMock).toHaveBeenCalledOnce();
                });
                expect(errorSpy).toHaveBeenCalledOnce();
                const messages = errorSpy.mock.calls[0][0] as unknown[];
                expect(messages).toContain("Failed loading the font:");
                expect(messages).toContain(created[1].face);
                expect((messages[messages.length - 1] as Error).message).toBe("bad font");
                await Promise.resolve();
                expect(startPrintMock).toHaveBeenCalledOnce();
            });
        });
    });

    describe("adopted stylesheets and shadow roots", () => {
        afterEach(() => {
            document.adoptedStyleSheets = [];
        });

        it("copies the host document's adoptedStyleSheets into the print document", () => {
            const sheet = new CSSStyleSheet();
            sheet.replaceSync("p { color: green; }");
            document.adoptedStyleSheets = [sheet];

            const { domDoc } = run("<p>hi</p>");

            expect(domDoc.adoptedStyleSheets).toHaveLength(1);
            expect(domDoc.adoptedStyleSheets[0]).not.toBe(sheet);
            expect(domDoc.adoptedStyleSheets[0].cssRules[0].cssText).toBe("p { color: green; }");
        });

        it("does not copy the host document's adoptedStyleSheets when ignoreGlobalStyles is set", () => {
            const sheet = new CSSStyleSheet();
            sheet.replaceSync("p { color: green; }");
            document.adoptedStyleSheets = [sheet];

            const { domDoc } = run("<p>hi</p>", { ignoreGlobalStyles: true });

            expect(domDoc.adoptedStyleSheets).toEqual([]);
        });

        it("still copies shadow roots' adoptedStyleSheets when ignoreGlobalStyles is set", () => {
            const documentSheet = new CSSStyleSheet();
            documentSheet.replaceSync("p { color: green; }");
            document.adoptedStyleSheets = [documentSheet];

            const content = makeContent("<div class='host'></div>");
            const shadowRoot = content.querySelector(".host")!.attachShadow({ mode: "open" });
            shadowRoot.innerHTML = "<b>in shadow</b>";
            // jsdom does not implement `ShadowRoot.adoptedStyleSheets`, so use an expando (see clone.test.ts)
            const shadowSheet = new CSSStyleSheet();
            shadowSheet.replaceSync("b { color: purple; }");
            Object.defineProperty(shadowRoot, "adoptedStyleSheets", { value: [shadowSheet], writable: true });

            const options = { copyShadowRoots: true, ignoreGlobalStyles: true };
            const iframe = mountIframe();
            handlePrintWindowOnLoad(iframe, makeData(content, options), options);

            const domDoc = iframe.contentDocument!;
            expect(domDoc.adoptedStyleSheets).toEqual([]);
            const copiedSheets = domDoc.querySelector(".host")!.shadowRoot!.adoptedStyleSheets as CSSStyleSheet[] | undefined;
            expect(copiedSheets).toHaveLength(1);
            expect(copiedSheets![0].cssRules[0].cssText).toBe("b { color: purple; }");
        });

        it("copies shadow root content only when copyShadowRoots is set", () => {
            const content = makeContent("<div class='host'></div>");
            content.querySelector(".host")!.attachShadow({ mode: "open" }).innerHTML = "<b>in shadow</b>";

            const withoutIframe = mountIframe();
            handlePrintWindowOnLoad(withoutIframe, makeData(content), {});
            expect(withoutIframe.contentDocument!.querySelector(".host")!.shadowRoot).toBeNull();
            withoutIframe.remove();

            const withIframe = mountIframe();
            handlePrintWindowOnLoad(withIframe, makeData(content), { copyShadowRoots: true });
            expect(withIframe.contentDocument!.querySelector(".host")!.shadowRoot?.innerHTML).toBe("<b>in shadow</b>");
        });
    });

    describe("suppressErrors", () => {
        it("produces no console output at all when every warning and error path is hit", () => {
            const logSpy = vi.spyOn(console, "log").mockImplementation(() => undefined);
            const infoSpy = vi.spyOn(console, "info").mockImplementation(() => undefined);
            const style = addHeadElement("<style>p { color: blue; }</style>") as HTMLStyleElement;
            Object.defineProperty(style.sheet!, "cssRules", {
                get() {
                    throw new Error("SecurityError: cannot access rules");
                },
            });
            addHeadElement("<link rel='stylesheet' href='https://example.com/a.css' disabled>");
            addHeadElement("<link rel='stylesheet' href=''>");
            addHeadElement("<link rel='stylesheet' href='https://example.com/missing.css'>");
            const content = makeContent(
                "<img src='https://example.com/ok.png'><img src='https://example.com/broken.png'><img src=''><canvas></canvas>",
            );
            const iframe = mountIframe();
            const options: UseReactToPrintOptions = {
                fonts: [{ family: "A", source: "url(a.woff2)" }],
                suppressErrors: true,
            };
            const data = makeData(content, options);
            (data.clonedContentNode as Element).querySelector("canvas")!.remove();

            handlePrintWindowOnLoad(iframe, data, options);
            // A duplicate load event for an already-loaded resource hits the debug log path
            FakeImage.bySrc("https://example.com/ok.png").onload!();
            FakeImage.bySrc("https://example.com/ok.png").onload!();
            FakeImage.bySrc("https://example.com/broken.png").onerror!(new Event("error"));
            dispatch(iframe.contentDocument!.head.querySelector("link")!, "error");

            expect(startPrintMock).toHaveBeenCalledOnce();
            for (const spy of [errorSpy, warnSpy, debugSpy, logSpy, infoSpy]) {
                expect(spy).not.toHaveBeenCalled();
            }
        });
    });
});
