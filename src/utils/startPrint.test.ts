import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_PRINT_WINDOW_ID } from "../consts";
import { removePreviousPrintIframe } from "./removePrintIframe";
import { startPrint } from "./startPrint";

const DESKTOP_USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";
const MOBILE_USER_AGENTS = [
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
];

/**
 * Mounts a print iframe the same way the library does (id + appended to `document.body`). jsdom
 * gives an attached iframe a real `contentWindow`/`contentDocument`. `focus` is stubbed because
 * jsdom does not implement it and would otherwise log "Not implemented" noise.
 */
function mountPrintIframe() {
    const iframe = document.createElement("iframe");
    iframe.id = DEFAULT_PRINT_WINDOW_ID;
    document.body.appendChild(iframe);
    const contentWindow = iframe.contentWindow!;
    const focus = vi.spyOn(contentWindow, "focus").mockImplementation(() => undefined);
    return { iframe, contentWindow, focus };
}

function stubNativePrint(contentWindow: Window, impl: () => void = () => undefined) {
    return vi.spyOn(contentWindow, "print").mockImplementation(impl);
}

function setUserAgent(userAgent: string) {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
}

describe("startPrint", () => {
    let originalTitle: string;

    beforeEach(() => {
        vi.useFakeTimers();
        document.body.innerHTML = "";
        originalTitle = document.title;
        setUserAgent(DESKTOP_USER_AGENT);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        document.body.innerHTML = "";
        document.title = originalTitle;
    });

    describe("printDelay", () => {
        it("defaults to a 500ms delay before printing", async () => {
            const { iframe } = mountPrintIframe();
            const print = vi.fn(() => Promise.resolve());

            startPrint(iframe, { print });

            await vi.advanceTimersByTimeAsync(499);
            expect(print).not.toHaveBeenCalled();

            await vi.advanceTimersByTimeAsync(1);
            expect(print).toHaveBeenCalledExactlyOnceWith(iframe);
        });

        it("uses a custom printDelay", async () => {
            const { iframe } = mountPrintIframe();
            const print = vi.fn(() => Promise.resolve());

            startPrint(iframe, { print, printDelay: 1500 });

            await vi.advanceTimersByTimeAsync(1499);
            expect(print).not.toHaveBeenCalled();

            await vi.advanceTimersByTimeAsync(1);
            expect(print).toHaveBeenCalledOnce();
        });

        it("honors a printDelay of 0 rather than falling back to the default", async () => {
            const { iframe } = mountPrintIframe();
            const print = vi.fn(() => Promise.resolve());

            startPrint(iframe, { print, printDelay: 0 });

            // Not synchronous: still deferred via setTimeout
            expect(print).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(0);
            expect(print).toHaveBeenCalledOnce();
        });

        it("applies the delay to the native print path too", async () => {
            const { iframe, contentWindow } = mountPrintIframe();
            const nativePrint = stubNativePrint(contentWindow);

            startPrint(iframe, { printDelay: 200 });

            await vi.advanceTimersByTimeAsync(199);
            expect(nativePrint).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(1);
            expect(nativePrint).toHaveBeenCalledOnce();
        });

        it("focuses the print window before printing", async () => {
            const { iframe, contentWindow, focus } = mountPrintIframe();
            const order: string[] = [];
            focus.mockImplementation(() => { order.push("focus"); });
            stubNativePrint(contentWindow, () => { order.push("print"); });

            startPrint(iframe, { printDelay: 0 });
            await vi.advanceTimersByTimeAsync(0);

            expect(order).toEqual(["focus", "print"]);
        });
    });

    describe("custom print", () => {
        it("calls onAfterPrint and removes the iframe once print resolves", async () => {
            const { iframe, contentWindow } = mountPrintIframe();
            const nativePrint = stubNativePrint(contentWindow);
            let resolvePrint!: () => void;
            const print = vi.fn(() => new Promise<void>((resolve) => { resolvePrint = resolve; }));
            // Record instead of asserting inside the callback: the library's promise chain would
            // swallow a failed assertion thrown from onAfterPrint
            let iframeMountedDuringOnAfterPrint: boolean | undefined;
            const onAfterPrint = vi.fn(() => {
                iframeMountedDuringOnAfterPrint = document.getElementById(DEFAULT_PRINT_WINDOW_ID) === iframe;
            });

            startPrint(iframe, { print, onAfterPrint, printDelay: 0 });
            await vi.advanceTimersByTimeAsync(0);

            expect(print).toHaveBeenCalledExactlyOnceWith(iframe);
            // Nothing happens until the custom print settles
            expect(onAfterPrint).not.toHaveBeenCalled();
            expect(document.getElementById(DEFAULT_PRINT_WINDOW_ID)).toBe(iframe);

            resolvePrint();
            await vi.advanceTimersByTimeAsync(0);

            expect(onAfterPrint).toHaveBeenCalledOnce();
            // onAfterPrint runs before the iframe is removed
            expect(iframeMountedDuringOnAfterPrint).toBe(true);
            expect(document.getElementById(DEFAULT_PRINT_WINDOW_ID)).toBeNull();
            // The native print is never used when a custom print is supplied
            expect(nativePrint).not.toHaveBeenCalled();
        });

        it("keeps the iframe when preserveAfterPrint is true", async () => {
            const { iframe } = mountPrintIframe();
            const onAfterPrint = vi.fn();

            startPrint(iframe, {
                print: () => Promise.resolve(),
                onAfterPrint,
                preserveAfterPrint: true,
                printDelay: 0,
            });
            await vi.advanceTimersByTimeAsync(0);

            expect(onAfterPrint).toHaveBeenCalledOnce();
            expect(document.getElementById(DEFAULT_PRINT_WINDOW_ID)).toBe(iframe);
        });

        it("ignores documentTitle (titles are only managed for the native print)", async () => {
            const { iframe } = mountPrintIframe();
            document.title = "Host page";
            let titleDuringPrint: string | undefined;
            const print = vi.fn(() => {
                titleDuringPrint = document.title;
                return Promise.resolve();
            });

            startPrint(iframe, { print, documentTitle: "Custom title", printDelay: 0 });
            await vi.advanceTimersByTimeAsync(0);

            expect(titleDuringPrint).toBe("Host page");
        });

        it("routes a rejection to onPrintError with the original Error, skipping onAfterPrint", async () => {
            const { iframe } = mountPrintIframe();
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
            const error = new Error("printer on fire");
            const onPrintError = vi.fn();
            const onAfterPrint = vi.fn();

            startPrint(iframe, {
                print: () => Promise.reject(error),
                onAfterPrint,
                onPrintError,
                printDelay: 0,
            });
            await vi.advanceTimersByTimeAsync(0);

            expect(onPrintError).toHaveBeenCalledExactlyOnceWith("print", error);
            expect(onAfterPrint).not.toHaveBeenCalled();
            // onPrintError takes over error reporting
            expect(errorSpy).not.toHaveBeenCalled();
        });

        it.each([
            ["throws", (handlerError: Error) => () => { throw handlerError; }],
            ["returns a promise that rejects", (handlerError: Error) => () => Promise.reject(handlerError)],
        ])("logs the error when onPrintError %s, and still removes the print iframe", async (_label, makeHandler) => {
            const { iframe } = mountPrintIframe();
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
            const handlerError = new Error("onPrintError failed");
            const onPrintError = vi.fn(makeHandler(handlerError));

            startPrint(iframe, {
                print: () => Promise.reject(new Error("printer on fire")),
                // Consumers can pass a promise-returning `onPrintError`, despite its `void` return type
                // eslint-disable-next-line @typescript-eslint/no-misused-promises
                onPrintError,
                printDelay: 0,
            });
            await vi.advanceTimersByTimeAsync(0);

            expect(onPrintError).toHaveBeenCalledOnce();
            expect(errorSpy).toHaveBeenCalledExactlyOnceWith(["An error was thrown by the specified `onPrintError` function:", handlerError]);
            expect(iframe.isConnected).toBe(false);
        });

        it("does not wait for a promise returned by onPrintError", async () => {
            const { iframe } = mountPrintIframe();
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
            const onPrintError = vi.fn(() => new Promise<void>(() => undefined));

            startPrint(iframe, {
                print: () => Promise.reject(new Error("printer on fire")),
                // Consumers can pass a promise-returning `onPrintError`, despite its `void` return type
                // eslint-disable-next-line @typescript-eslint/no-misused-promises
                onPrintError,
                printDelay: 0,
            });
            await vi.advanceTimersByTimeAsync(0);

            expect(onPrintError).toHaveBeenCalledOnce();
            expect(iframe.isConnected).toBe(false);
            expect(errorSpy).not.toHaveBeenCalled();
        });

        it("wraps a non-Error rejection in a generic Error for onPrintError", async () => {
            const { iframe } = mountPrintIframe();
            const onPrintError = vi.fn();

            startPrint(iframe, {
                // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
                print: () => Promise.reject("just a string"),
                onPrintError,
                printDelay: 0,
            });
            await vi.advanceTimersByTimeAsync(0);

            expect(onPrintError).toHaveBeenCalledOnce();
            const [location, reported] = onPrintError.mock.calls[0] as [string, Error];
            expect(location).toBe("print");
            expect(reported).toBeInstanceOf(Error);
            expect(reported.message).toBe("Unknown Error");
        });

        it("logs an error when print rejects and there is no onPrintError", async () => {
            const { iframe } = mountPrintIframe();
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
            const onAfterPrint = vi.fn();
            const error = new Error("nope");

            startPrint(iframe, {
                print: () => Promise.reject(error),
                onAfterPrint,
                printDelay: 0,
            });
            await vi.advanceTimersByTimeAsync(0);

            expect(errorSpy).toHaveBeenCalledExactlyOnceWith(["An error was thrown by the specified `print` function:", error]);
            expect(onAfterPrint).not.toHaveBeenCalled();
        });

        it("logs a non-Error rejection as-is when there is no onPrintError", async () => {
            const { iframe } = mountPrintIframe();
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

            startPrint(iframe, {
                // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
                print: () => Promise.reject("printer offline"),
                printDelay: 0,
            });
            await vi.advanceTimersByTimeAsync(0);

            expect(errorSpy).toHaveBeenCalledExactlyOnceWith(["An error was thrown by the specified `print` function:", "printer offline"]);
        });

        it("logs nothing when print rejects and suppressErrors is set", async () => {
            const { iframe } = mountPrintIframe();
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
            const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);

            startPrint(iframe, {
                print: () => Promise.reject(new Error("nope")),
                printDelay: 0,
                suppressErrors: true,
            });
            await vi.advanceTimersByTimeAsync(0);

            expect(errorSpy).not.toHaveBeenCalled();
            expect(warnSpy).not.toHaveBeenCalled();
        });

        it("removes the iframe when print rejects", async () => {
            const { iframe } = mountPrintIframe();
            const onPrintError = vi.fn();

            startPrint(iframe, {
                print: () => Promise.reject(new Error("nope")),
                onPrintError,
                printDelay: 0,
            });
            await vi.advanceTimersByTimeAsync(0);

            expect(onPrintError).toHaveBeenCalledOnce();
            expect(iframe.isConnected).toBe(false);
        });

        it("keeps the iframe when print rejects and preserveAfterPrint is true", async () => {
            const { iframe } = mountPrintIframe();

            startPrint(iframe, {
                print: () => Promise.reject(new Error("nope")),
                onPrintError: vi.fn(),
                preserveAfterPrint: true,
                printDelay: 0,
            });
            await vi.advanceTimersByTimeAsync(0);

            expect(iframe.isConnected).toBe(true);
        });

        it("routes a synchronous throw from print to onPrintError, like a rejection", async () => {
            const { iframe } = mountPrintIframe();
            const error = new Error("thrown before returning a promise");
            const onPrintError = vi.fn();
            const onAfterPrint = vi.fn();

            startPrint(iframe, {
                print: () => { throw error; },
                onAfterPrint,
                onPrintError,
                printDelay: 0,
            });
            await vi.advanceTimersByTimeAsync(0);

            expect(onPrintError).toHaveBeenCalledExactlyOnceWith("print", error);
            expect(onAfterPrint).not.toHaveBeenCalled();
            expect(iframe.isConnected).toBe(false);
        });

        it("logs a synchronous throw from print, with the error, when there is no onPrintError", async () => {
            const { iframe } = mountPrintIframe();
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
            const error = new Error("thrown before returning a promise");

            startPrint(iframe, {
                print: () => { throw error; },
                printDelay: 0,
            });
            await vi.advanceTimersByTimeAsync(0);

            expect(errorSpy).toHaveBeenCalledExactlyOnceWith(["An error was thrown by the specified `print` function:", error]);
        });

        it("reports an onAfterPrint throw as an onAfterPrint error, not a print error, and removes the iframe", async () => {
            const { iframe } = mountPrintIframe();
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
            const error = new Error("onAfterPrint failed");
            const onPrintError = vi.fn();

            startPrint(iframe, {
                print: () => Promise.resolve(),
                onAfterPrint: () => { throw error; },
                onPrintError,
                printDelay: 0,
            });
            await vi.advanceTimersByTimeAsync(0);

            expect(onPrintError).not.toHaveBeenCalled();
            expect(errorSpy).toHaveBeenCalledExactlyOnceWith(["An error was thrown by the specified `onAfterPrint` function:", error]);
            expect(iframe.isConnected).toBe(false);
        });

        it("logs an async onAfterPrint rejection as an onAfterPrint error, not a print error", async () => {
            const { iframe } = mountPrintIframe();
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
            const error = new Error("onAfterPrint failed");
            const onPrintError = vi.fn();

            startPrint(iframe, {
                print: () => Promise.resolve(),
                // Consumers can pass a promise-returning `onAfterPrint`, despite its `() => void` type
                // eslint-disable-next-line @typescript-eslint/no-misused-promises
                onAfterPrint: () => Promise.reject(error),
                onPrintError,
                printDelay: 0,
            });
            await vi.advanceTimersByTimeAsync(0);

            expect(onPrintError).not.toHaveBeenCalled();
            expect(errorSpy).toHaveBeenCalledExactlyOnceWith(["An error was thrown by the specified `onAfterPrint` function:", error]);
            expect(iframe.isConnected).toBe(false);
        });
    });

    describe("native print", () => {
        it("logs an onAfterPrint throw and still removes the iframe", async () => {
            const { iframe, contentWindow } = mountPrintIframe();
            stubNativePrint(contentWindow);
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
            const error = new Error("onAfterPrint failed");

            startPrint(iframe, {
                onAfterPrint: () => { throw error; },
                printDelay: 0,
            });
            await vi.advanceTimersByTimeAsync(0);

            expect(errorSpy).toHaveBeenCalledExactlyOnceWith(["An error was thrown by the specified `onAfterPrint` function:", error]);
            expect(iframe.isConnected).toBe(false);
        });

        it("logs an async onAfterPrint rejection, and removes the iframe without waiting for it", async () => {
            const { iframe, contentWindow } = mountPrintIframe();
            stubNativePrint(contentWindow);
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
            const error = new Error("onAfterPrint failed");
            let rejectAfterPrint: (reason: unknown) => void = () => undefined;

            startPrint(iframe, {
                // Consumers can pass a promise-returning `onAfterPrint`, despite its `() => void` type
                // eslint-disable-next-line @typescript-eslint/no-misused-promises
                onAfterPrint: () => new Promise<void>((_resolve, reject) => { rejectAfterPrint = reject; }),
                printDelay: 0,
            });
            await vi.advanceTimersByTimeAsync(0);

            // The iframe is removed while `onAfterPrint`'s promise is still pending
            expect(iframe.isConnected).toBe(false);
            expect(errorSpy).not.toHaveBeenCalled();

            rejectAfterPrint(error);
            await vi.advanceTimersByTimeAsync(0);

            expect(errorSpy).toHaveBeenCalledExactlyOnceWith(["An error was thrown by the specified `onAfterPrint` function:", error]);
        });

        it("logs nothing for an async onAfterPrint that fulfills", async () => {
            const { iframe, contentWindow } = mountPrintIframe();
            stubNativePrint(contentWindow);
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

            startPrint(iframe, {
                // Consumers can pass a promise-returning `onAfterPrint`, despite its `() => void` type
                // eslint-disable-next-line @typescript-eslint/no-misused-promises
                onAfterPrint: () => Promise.resolve(),
                printDelay: 0,
            });
            await vi.advanceTimersByTimeAsync(0);

            expect(errorSpy).not.toHaveBeenCalled();
            expect(iframe.isConnected).toBe(false);
        });

        it("logs a non-Error rejection from an async onAfterPrint as-is", async () => {
            const { iframe, contentWindow } = mountPrintIframe();
            stubNativePrint(contentWindow);
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

            startPrint(iframe, {
                // Consumers can pass a promise-returning `onAfterPrint`, despite its `() => void` type
                // eslint-disable-next-line @typescript-eslint/no-misused-promises
                onAfterPrint: () => Promise.reject("not an Error"), // eslint-disable-line @typescript-eslint/prefer-promise-reject-errors
                printDelay: 0,
            });
            await vi.advanceTimersByTimeAsync(0);

            expect(errorSpy).toHaveBeenCalledExactlyOnceWith(["An error was thrown by the specified `onAfterPrint` function:", "not an Error"]);
        });

        it("logs nothing for an async onAfterPrint rejection when suppressErrors is set", async () => {
            const { iframe, contentWindow } = mountPrintIframe();
            stubNativePrint(contentWindow);
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

            startPrint(iframe, {
                // Consumers can pass a promise-returning `onAfterPrint`, despite its `() => void` type
                // eslint-disable-next-line @typescript-eslint/no-misused-promises
                onAfterPrint: () => Promise.reject(new Error("onAfterPrint failed")),
                printDelay: 0,
                suppressErrors: true,
            });
            await vi.advanceTimersByTimeAsync(0);

            expect(errorSpy).not.toHaveBeenCalled();
            expect(iframe.isConnected).toBe(false);
        });

        it("logs nothing for an onAfterPrint throw when suppressErrors is set", async () => {
            const { iframe, contentWindow } = mountPrintIframe();
            stubNativePrint(contentWindow);
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

            startPrint(iframe, {
                onAfterPrint: () => { throw new Error("onAfterPrint failed"); },
                printDelay: 0,
                suppressErrors: true,
            });
            await vi.advanceTimersByTimeAsync(0);

            expect(errorSpy).not.toHaveBeenCalled();
            expect(iframe.isConnected).toBe(false);
        });

        it("calls contentWindow.print, then onAfterPrint, then removes the iframe", async () => {
            const { iframe, contentWindow } = mountPrintIframe();
            const order: string[] = [];
            const nativePrint = stubNativePrint(contentWindow, () => { order.push("print"); });
            const onAfterPrint = vi.fn(() => { order.push("onAfterPrint"); });

            startPrint(iframe, { onAfterPrint, printDelay: 0 });
            await vi.advanceTimersByTimeAsync(0);

            expect(nativePrint).toHaveBeenCalledOnce();
            expect(order).toEqual(["print", "onAfterPrint"]);
            expect(document.getElementById(DEFAULT_PRINT_WINDOW_ID)).toBeNull();
        });

        it("keeps the iframe when preserveAfterPrint is true", async () => {
            const { iframe, contentWindow } = mountPrintIframe();
            stubNativePrint(contentWindow);

            startPrint(iframe, { preserveAfterPrint: true, printDelay: 0 });
            await vi.advanceTimersByTimeAsync(0);

            expect(document.getElementById(DEFAULT_PRINT_WINDOW_ID)).toBe(iframe);
        });

        it("applies a string documentTitle to both documents during print and restores them afterwards", async () => {
            const { iframe, contentWindow } = mountPrintIframe();
            document.title = "Host page";
            iframe.contentDocument!.title = "Iframe page";
            const titlesDuringPrint: { owner?: string; content?: string } = {};
            stubNativePrint(contentWindow, () => {
                titlesDuringPrint.owner = iframe.ownerDocument.title;
                titlesDuringPrint.content = iframe.contentDocument!.title;
            });

            startPrint(iframe, { documentTitle: "Invoice 42", preserveAfterPrint: true, printDelay: 0 });
            await vi.advanceTimersByTimeAsync(0);

            expect(titlesDuringPrint).toEqual({ owner: "Invoice 42", content: "Invoice 42" });
            expect(document.title).toBe("Host page");
            expect(iframe.contentDocument!.title).toBe("Iframe page");
        });

        it("evaluates a function documentTitle at print time, once", async () => {
            const { iframe, contentWindow } = mountPrintIframe();
            document.title = "Host page";
            let counter = 0;
            const documentTitle = vi.fn(() => `Report ${++counter}`);
            const titlesDuringPrint: { owner?: string; content?: string } = {};
            stubNativePrint(contentWindow, () => {
                titlesDuringPrint.owner = iframe.ownerDocument.title;
                titlesDuringPrint.content = iframe.contentDocument!.title;
            });

            startPrint(iframe, { documentTitle, preserveAfterPrint: true, printDelay: 100 });

            // Not evaluated until printing actually happens
            expect(documentTitle).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(100);

            expect(documentTitle).toHaveBeenCalledOnce();
            expect(titlesDuringPrint).toEqual({ owner: "Report 1", content: "Report 1" });
            expect(document.title).toBe("Host page");
            expect(iframe.contentDocument!.title).toBe("");
        });

        it("does not touch titles when documentTitle is unset", async () => {
            const { iframe, contentWindow } = mountPrintIframe();
            document.title = "Host page";
            iframe.contentDocument!.title = "Iframe page";
            const ownerTitleSetter = vi.spyOn(iframe.ownerDocument, "title", "set");
            let titleDuringPrint: string | undefined;
            stubNativePrint(contentWindow, () => { titleDuringPrint = document.title; });

            startPrint(iframe, { preserveAfterPrint: true, printDelay: 0 });
            await vi.advanceTimersByTimeAsync(0);

            expect(titleDuringPrint).toBe("Host page");
            expect(ownerTitleSetter).not.toHaveBeenCalled();
            expect(iframe.contentDocument!.title).toBe("Iframe page");
        });

        it("does not touch titles when documentTitle resolves to an empty string", async () => {
            const { iframe, contentWindow } = mountPrintIframe();
            document.title = "Host page";
            const ownerTitleSetter = vi.spyOn(iframe.ownerDocument, "title", "set");
            stubNativePrint(contentWindow);

            startPrint(iframe, { documentTitle: () => "", printDelay: 0 });
            await vi.advanceTimersByTimeAsync(0);

            expect(ownerTitleSetter).not.toHaveBeenCalled();
            expect(document.title).toBe("Host page");
        });

        it("logs an error but still calls onAfterPrint when contentWindow.print is missing", async () => {
            const { iframe, contentWindow } = mountPrintIframe();
            Object.defineProperty(contentWindow, "print", { value: undefined, configurable: true });
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
            const onAfterPrint = vi.fn();

            startPrint(iframe, { onAfterPrint, printDelay: 0 });
            await vi.advanceTimersByTimeAsync(0);

            expect(errorSpy).toHaveBeenCalledOnce();
            expect(String((errorSpy.mock.calls[0][0] as unknown[])[0])).toContain("does not have a `print` method");
            expect(onAfterPrint).toHaveBeenCalledOnce();
            expect(document.getElementById(DEFAULT_PRINT_WINDOW_ID)).toBeNull();
        });

        it("does not log when contentWindow.print is missing and suppressErrors is set", async () => {
            const { iframe, contentWindow } = mountPrintIframe();
            Object.defineProperty(contentWindow, "print", { value: undefined, configurable: true });
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
            const onAfterPrint = vi.fn();

            startPrint(iframe, { onAfterPrint, printDelay: 0, suppressErrors: true });
            await vi.advanceTimersByTimeAsync(0);

            expect(errorSpy).not.toHaveBeenCalled();
            expect(onAfterPrint).toHaveBeenCalledOnce();
        });

        it("calls onAfterPrint immediately after print on desktop", async () => {
            const { iframe, contentWindow } = mountPrintIframe();
            stubNativePrint(contentWindow);
            const onAfterPrint = vi.fn();

            startPrint(iframe, { onAfterPrint, printDelay: 0 });
            // Exactly the print delay, with no extra time for a mobile deferral
            await vi.advanceTimersByTimeAsync(0);

            expect(onAfterPrint).toHaveBeenCalledOnce();
        });

        it.each(MOBILE_USER_AGENTS)("defers onAfterPrint and iframe removal by 500ms on mobile (%s)", async (userAgent) => {
            setUserAgent(userAgent);
            const { iframe, contentWindow } = mountPrintIframe();
            const nativePrint = stubNativePrint(contentWindow);
            const onAfterPrint = vi.fn();

            startPrint(iframe, { onAfterPrint, printDelay: 100 });

            await vi.advanceTimersByTimeAsync(100);
            expect(nativePrint).toHaveBeenCalledOnce();
            expect(onAfterPrint).not.toHaveBeenCalled();

            await vi.advanceTimersByTimeAsync(499);
            expect(onAfterPrint).not.toHaveBeenCalled();
            expect(document.getElementById(DEFAULT_PRINT_WINDOW_ID)).toBe(iframe);

            await vi.advanceTimersByTimeAsync(1);
            expect(onAfterPrint).toHaveBeenCalledOnce();
            expect(document.getElementById(DEFAULT_PRINT_WINDOW_ID)).toBeNull();
        });

        it.each(MOBILE_USER_AGENTS)("keeps documentTitle applied until the print dialog has opened on mobile (%s)", async (userAgent) => {
            // Mobile print dialogs read the title after print() returns (#791)
            setUserAgent(userAgent);
            const { iframe, contentWindow } = mountPrintIframe();
            document.title = "Host page";
            iframe.contentDocument!.title = "Iframe page";
            stubNativePrint(contentWindow);

            startPrint(iframe, { documentTitle: "Invoice 42", preserveAfterPrint: true, printDelay: 0 });

            await vi.advanceTimersByTimeAsync(0);
            expect(document.title).toBe("Invoice 42");
            expect(iframe.contentDocument!.title).toBe("Invoice 42");

            await vi.advanceTimersByTimeAsync(499);
            expect(document.title).toBe("Invoice 42");
            expect(iframe.contentDocument!.title).toBe("Invoice 42");

            await vi.advanceTimersByTimeAsync(1);
            expect(document.title).toBe("Host page");
            expect(iframe.contentDocument!.title).toBe("Iframe page");
        });

        it.each([DESKTOP_USER_AGENT, ...MOBILE_USER_AGENTS])("restores the titles before onAfterPrint runs and the iframe is removed (%s)", async (userAgent) => {
            setUserAgent(userAgent);
            const { iframe, contentWindow } = mountPrintIframe();
            document.title = "Host page";
            iframe.contentDocument!.title = "Iframe page";
            stubNativePrint(contentWindow);
            const seenByOnAfterPrint: { owner?: string; content?: string; iframeMounted?: boolean } = {};
            const onAfterPrint = vi.fn(() => {
                seenByOnAfterPrint.owner = document.title;
                seenByOnAfterPrint.content = iframe.contentDocument?.title;
                seenByOnAfterPrint.iframeMounted = document.getElementById(DEFAULT_PRINT_WINDOW_ID) === iframe;
            });

            startPrint(iframe, { documentTitle: "Invoice 42", onAfterPrint, printDelay: 0 });
            await vi.advanceTimersByTimeAsync(500);

            expect(onAfterPrint).toHaveBeenCalledOnce();
            expect(seenByOnAfterPrint).toEqual({ owner: "Host page", content: "Iframe page", iframeMounted: true });
            expect(document.getElementById(DEFAULT_PRINT_WINDOW_ID)).toBeNull();
        });

        it("does not touch titles on mobile when documentTitle is unset", async () => {
            setUserAgent(MOBILE_USER_AGENTS[0]);
            const { iframe, contentWindow } = mountPrintIframe();
            document.title = "Host page";
            const ownerTitleSetter = vi.spyOn(iframe.ownerDocument, "title", "set");
            stubNativePrint(contentWindow);

            startPrint(iframe, { printDelay: 0 });
            await vi.advanceTimersByTimeAsync(500);

            expect(ownerTitleSetter).not.toHaveBeenCalled();
            expect(document.title).toBe("Host page");
        });

        it("does not apply the mobile deferral to a custom print", async () => {
            setUserAgent(MOBILE_USER_AGENTS[0]);
            const { iframe } = mountPrintIframe();
            const onAfterPrint = vi.fn();

            startPrint(iframe, { print: () => Promise.resolve(), onAfterPrint, printDelay: 0 });
            await vi.advanceTimersByTimeAsync(0);

            expect(onAfterPrint).toHaveBeenCalledOnce();
        });
    });

    describe("when the print iframe is removed before printing starts", () => {
        it("logs only a debug message when a newer print replaced it, and neither prints nor calls onAfterPrint", async () => {
            const { iframe, contentWindow } = mountPrintIframe();
            const nativePrint = stubNativePrint(contentWindow);
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
            const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
            const debugSpy = vi.spyOn(console, "debug").mockImplementation(() => undefined);
            const onAfterPrint = vi.fn();
            const onPrintError = vi.fn();

            startPrint(iframe, { onAfterPrint, onPrintError, printDelay: 100 });
            removePreviousPrintIframe();
            await vi.advanceTimersByTimeAsync(1000);

            expect(nativePrint).not.toHaveBeenCalled();
            expect(onAfterPrint).not.toHaveBeenCalled();
            expect(onPrintError).not.toHaveBeenCalled();
            expect(errorSpy).not.toHaveBeenCalled();
            expect(warnSpy).not.toHaveBeenCalled();
            expect(debugSpy).toHaveBeenCalledExactlyOnceWith([
                "Printing was cancelled because a newer print started before this one was ready to print. Only the newer print will be printed.",
            ]);
        });

        it("does not log the debug message for a replaced print when suppressErrors is set", async () => {
            const { iframe } = mountPrintIframe();
            const debugSpy = vi.spyOn(console, "debug").mockImplementation(() => undefined);

            startPrint(iframe, { printDelay: 100, suppressErrors: true });
            removePreviousPrintIframe();
            await vi.advanceTimersByTimeAsync(1000);

            expect(debugSpy).not.toHaveBeenCalled();
        });

        it("logs that it was removed when something else removed it", async () => {
            const { iframe, contentWindow } = mountPrintIframe();
            const nativePrint = stubNativePrint(contentWindow);
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
            const onAfterPrint = vi.fn();

            startPrint(iframe, { onAfterPrint, printDelay: 100 });
            iframe.remove();
            await vi.advanceTimersByTimeAsync(100);

            expect(errorSpy).toHaveBeenCalledOnce();
            expect(String((errorSpy.mock.calls[0][0] as unknown[])[0])).toContain("print iframe was removed from the document before printing started");
            expect(nativePrint).not.toHaveBeenCalled();
            expect(onAfterPrint).not.toHaveBeenCalled();
        });

        it("does not log when suppressErrors is set", async () => {
            const iframe = document.createElement("iframe");
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

            startPrint(iframe, { printDelay: 0, suppressErrors: true });
            await vi.advanceTimersByTimeAsync(0);

            expect(errorSpy).not.toHaveBeenCalled();
        });
    });

    describe("without a contentWindow", () => {
        it("logs an error and neither prints nor calls onAfterPrint", async () => {
            // Browsers give an attached iframe a contentWindow; this guards against one that doesn't
            const { iframe } = mountPrintIframe();
            vi.spyOn(iframe, "contentWindow", "get").mockReturnValue(null);
            const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
            const print = vi.fn(() => Promise.resolve());
            const onAfterPrint = vi.fn();
            const onPrintError = vi.fn();

            startPrint(iframe, { print, onAfterPrint, onPrintError, printDelay: 0 });
            await vi.advanceTimersByTimeAsync(0);

            expect(errorSpy).toHaveBeenCalledOnce();
            expect(String((errorSpy.mock.calls[0][0] as unknown[])[0])).toContain("`contentWindow` of the print iframe did not load");
            expect(print).not.toHaveBeenCalled();
            expect(onAfterPrint).not.toHaveBeenCalled();
            expect(onPrintError).not.toHaveBeenCalled();
        });
    });

    describe("cleanup after printing", () => {
        it.each(MOBILE_USER_AGENTS)("removes only its own iframe, not a newer print's (%s)", async (userAgent) => {
            setUserAgent(userAgent);
            const first = mountPrintIframe();
            stubNativePrint(first.contentWindow);
            const onAfterPrint = vi.fn();

            startPrint(first.iframe, { onAfterPrint, printDelay: 0 });
            await vi.advanceTimersByTimeAsync(0);

            // A new print starts during the first print's mobile dialog delay
            removePreviousPrintIframe();
            const second = mountPrintIframe();
            await vi.advanceTimersByTimeAsync(500);

            // The first print finished normally, without removing the second print's iframe
            expect(onAfterPrint).toHaveBeenCalledOnce();
            expect(second.iframe.isConnected).toBe(true);
        });

        it("removes only its own iframe when a custom print resolves after a newer print started", async () => {
            const first = mountPrintIframe();
            let resolvePrint!: () => void;
            const print = vi.fn(() => new Promise<void>((resolve) => { resolvePrint = resolve; }));
            const onAfterPrint = vi.fn();

            startPrint(first.iframe, { print, onAfterPrint, printDelay: 0 });
            await vi.advanceTimersByTimeAsync(0);
            expect(print).toHaveBeenCalledOnce();

            removePreviousPrintIframe();
            const second = mountPrintIframe();
            resolvePrint();
            await vi.advanceTimersByTimeAsync(0);

            expect(onAfterPrint).toHaveBeenCalledOnce();
            expect(second.iframe.isConnected).toBe(true);
        });
    });
});
