import React, { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, renderHook } from "@testing-library/react";

import { useReactToPrint } from "./useReactToPrint";
import { DEFAULT_PRINT_WINDOW_ID } from "../consts";
import type { UseReactToPrintOptions } from "../types/UseReactToPrintOptions";

/**
 * jsdom does not implement `iframe.contentWindow.print`, so these tests drive the flow through the
 * custom `print` option (a Promise), which exercises the same path that triggers `onAfterPrint`,
 * iframe cleanup, and error handling. Real `window.print` behavior is covered by the Playwright
 * smoke tests.
 */

/** Renders the hook against a freshly-mounted content node and returns the print callback. */
function setup(options: Omit<UseReactToPrintOptions, "contentRef">) {
    const { result } = renderHook(() => {
        const contentRef = useRef<HTMLDivElement>(null);
        const handlePrint = useReactToPrint({ ...options, contentRef });
        return { contentRef, handlePrint };
    });

    // Mount actual content for the ref to point at
    render(<div ref={result.current.contentRef}>printable content</div>);

    return result;
}

describe("useReactToPrint", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        document.body.innerHTML = "";
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        document.body.innerHTML = "";
    });

    it("runs onBeforePrint before mounting the print iframe", async () => {
        const order: string[] = [];
        let iframeMountedDuringOnBeforePrint: boolean | undefined;
        const onBeforePrint = vi.fn(() => {
            order.push("before");
            iframeMountedDuringOnBeforePrint = document.getElementById(DEFAULT_PRINT_WINDOW_ID) !== null;
            return Promise.resolve();
        });
        const print = vi.fn(() => {
            order.push("print");
            return Promise.resolve();
        });

        const result = setup({ onBeforePrint, print });

        await act(async () => {
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });

        expect(onBeforePrint).toHaveBeenCalledOnce();
        expect(iframeMountedDuringOnBeforePrint).toBe(false);
        expect(print).toHaveBeenCalledOnce();
        expect(order).toEqual(["before", "print"]);
    });

    it("calls the custom print function and then onAfterPrint", async () => {
        const print = vi.fn<(target: HTMLIFrameElement) => Promise<void>>(() => Promise.resolve());
        const onAfterPrint = vi.fn();

        const result = setup({ print, onAfterPrint });

        await act(async () => {
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });

        expect(print).toHaveBeenCalledOnce();
        // The custom print receives the print iframe
        expect(print.mock.calls[0][0]).toBeInstanceOf(HTMLIFrameElement);
        expect(onAfterPrint).toHaveBeenCalledOnce();
    });

    it("waits printDelay ms before printing", async () => {
        const print = vi.fn(() => Promise.resolve());

        const result = setup({ print, printDelay: 2000 });

        await act(async () => {
            result.current.handlePrint();
            await vi.advanceTimersByTimeAsync(1999);
        });
        // The iframe has loaded and is just waiting on the delay (the default of 500ms would
        // already have printed by now)
        expect(document.getElementById(DEFAULT_PRINT_WINDOW_ID)).toBeInstanceOf(HTMLIFrameElement);
        expect(print).not.toHaveBeenCalled();

        await act(async () => {
            await vi.advanceTimersByTimeAsync(1);
        });
        expect(print).toHaveBeenCalledOnce();
    });

    it("uses a 500ms print delay by default", async () => {
        const print = vi.fn(() => Promise.resolve());

        const result = setup({ print });

        await act(async () => {
            result.current.handlePrint();
            await vi.advanceTimersByTimeAsync(499);
        });
        expect(print).not.toHaveBeenCalled();

        await act(async () => {
            await vi.advanceTimersByTimeAsync(1);
        });
        expect(print).toHaveBeenCalledOnce();
    });

    it("routes onBeforePrint rejections to onPrintError and does not print", async () => {
        const print = vi.fn(() => Promise.resolve());
        const onPrintError = vi.fn();
        const onBeforePrint = vi.fn(() => Promise.reject(new Error("nope")));
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

        const result = setup({ onBeforePrint, onPrintError, print });

        await act(async () => {
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });

        // onPrintError takes over error reporting
        expect(errorSpy).not.toHaveBeenCalled();
        expect(onPrintError).toHaveBeenCalledOnce();
        expect(onPrintError.mock.calls[0][0]).toBe("onBeforePrint");
        expect(onPrintError.mock.calls[0][1]).toBeInstanceOf(Error);
        expect(print).not.toHaveBeenCalled();
    });

    it("removes the print iframe after printing by default", async () => {
        const print = vi.fn(() => Promise.resolve());

        const result = setup({ print });

        await act(async () => {
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });

        expect(document.getElementById(DEFAULT_PRINT_WINDOW_ID)).toBeNull();
    });

    it("logs and does nothing when there is no content to print", async () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const print = vi.fn(() => Promise.resolve());

        // No content mounted: the ref stays null
        const { result } = renderHook(() => {
            const contentRef = useRef<HTMLDivElement>(null);
            return useReactToPrint({ contentRef, print });
        });

        await act(async () => {
            result.current();
            await vi.runAllTimersAsync();
        });

        expect(errorSpy).toHaveBeenCalled();
        expect(print).not.toHaveBeenCalled();
    });
});

/** Snapshot of the print iframe at the moment the custom `print` is invoked. */
interface PrintSnapshot {
    iframe: HTMLIFrameElement;
    bodyHTML: string;
    headHTML: string;
}

function recordingPrint() {
    const snapshots: PrintSnapshot[] = [];
    const print = vi.fn((iframe: HTMLIFrameElement) => {
        snapshots.push({
            iframe,
            bodyHTML: iframe.contentDocument!.body.innerHTML,
            headHTML: iframe.contentDocument!.head.innerHTML,
        });
        return Promise.resolve();
    });
    return { print, snapshots };
}

function getPrintIframes(): HTMLIFrameElement[] {
    return Array.from(document.querySelectorAll<HTMLIFrameElement>(`#${DEFAULT_PRINT_WINDOW_ID}`));
}

describe("useReactToPrint (additional paths)", () => {
    let originalTitle: string;

    beforeEach(() => {
        vi.useFakeTimers();
        originalTitle = document.title;
        document.head.innerHTML = "";
        document.body.innerHTML = "";
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        document.title = originalTitle;
        document.head.innerHTML = "";
        document.body.innerHTML = "";
    });

    it("returns the same callback across re-renders with unchanged options, and a new one when they change", () => {
        const print = vi.fn(() => Promise.resolve());
        const { result, rerender } = renderHook(
            ({ documentTitle }: { documentTitle: string }) => useReactToPrint({ documentTitle, print }),
            { initialProps: { documentTitle: "a" } },
        );
        const first = result.current;

        rerender({ documentTitle: "a" });
        expect(result.current).toBe(first);

        rerender({ documentTitle: "b" });
        expect(result.current).not.toBe(first);
    });

    it("prints a clone of the referenced content inside the print iframe", async () => {
        const { print, snapshots } = recordingPrint();
        const result = setup({ print });

        await act(async () => {
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });

        expect(snapshots).toHaveLength(1);
        expect(snapshots[0].bodyHTML).toBe("<div>printable content</div>");
        // The original content is still in the host page
        expect(result.current.contentRef.current?.isConnected).toBe(true);
    });

    it("prints optional content passed to the callback when there is no contentRef", async () => {
        const { print, snapshots } = recordingPrint();
        const { result } = renderHook(() => useReactToPrint({ print }));
        const node = document.createElement("section");
        node.textContent = "from callback";

        await act(async () => {
            result.current(() => node);
            await vi.runAllTimersAsync();
        });

        expect(snapshots).toHaveLength(1);
        expect(snapshots[0].bodyHTML).toBe("<section>from callback</section>");
    });

    it("prints a Text node returned by the callback", async () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const { print, snapshots } = recordingPrint();
        const { result } = renderHook(() => useReactToPrint({ print }));
        const text = document.createTextNode("text node content");
        document.body.appendChild(text);

        await act(async () => {
            result.current(() => text);
            await vi.runAllTimersAsync();
        });

        expect(errorSpy).not.toHaveBeenCalled();
        expect(snapshots).toHaveLength(1);
        expect(snapshots[0].bodyHTML).toBe("text node content");
    });

    it("prefers optional content over contentRef, and warns about it", async () => {
        const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const { print, snapshots } = recordingPrint();
        const result = setup({ print });
        const node = document.createElement("section");
        node.textContent = "override";

        await act(async () => {
            result.current.handlePrint(() => node);
            await vi.runAllTimersAsync();
        });

        expect(snapshots[0].bodyHTML).toBe("<section>override</section>");
        expect(warnSpy).toHaveBeenCalledOnce();
        expect(String((warnSpy.mock.calls[0][0] as unknown[])[0])).toContain("The `contentRef` option will be ignored");
    });

    it("falls back to contentRef when the callback receives an event (used directly as an onClick)", async () => {
        const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const { print, snapshots } = recordingPrint();
        const result = setup({ print });
        const fakeEvent = { type: "click" } as unknown as React.UIEvent;

        await act(async () => {
            result.current.handlePrint(fakeEvent);
            await vi.runAllTimersAsync();
        });

        expect(snapshots[0].bodyHTML).toBe("<div>printable content</div>");
        expect(warnSpy).not.toHaveBeenCalled();
    });

    it("logs 'There is nothing to print' when optional content returns null", async () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const print = vi.fn(() => Promise.resolve());
        const { result } = renderHook(() => useReactToPrint({ print }));

        await act(async () => {
            result.current(() => null);
            await vi.runAllTimersAsync();
        });

        expect(errorSpy).toHaveBeenCalledExactlyOnceWith(["There is nothing to print"]);
        expect(print).not.toHaveBeenCalled();
        expect(getPrintIframes()).toHaveLength(0);
    });

    it("logs nothing when there is nothing to print and suppressErrors is set", async () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const print = vi.fn(() => Promise.resolve());
        const { result } = renderHook(() => {
            const contentRef = useRef<HTMLDivElement>(null);
            return useReactToPrint({ contentRef, print, suppressErrors: true });
        });

        await act(async () => {
            result.current();
            await vi.runAllTimersAsync();
        });

        expect(errorSpy).not.toHaveBeenCalled();
        expect(print).not.toHaveBeenCalled();
    });

    it("routes custom print rejections to onPrintError('print') and skips onAfterPrint", async () => {
        const error = new Error("print failed");
        const print = vi.fn(() => Promise.reject(error));
        const onPrintError = vi.fn();
        const onAfterPrint = vi.fn();

        const result = setup({ print, onPrintError, onAfterPrint });

        await act(async () => {
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });

        expect(onPrintError).toHaveBeenCalledExactlyOnceWith("print", error);
        expect(onAfterPrint).not.toHaveBeenCalled();
    });

    it("keeps the print iframe after printing when preserveAfterPrint is true", async () => {
        const { print, snapshots } = recordingPrint();
        const onAfterPrint = vi.fn();
        const result = setup({ print, onAfterPrint, preserveAfterPrint: true });

        await act(async () => {
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });

        expect(onAfterPrint).toHaveBeenCalledOnce();
        expect(getPrintIframes()).toEqual([snapshots[0].iframe]);
    });

    it("removes a pre-existing print iframe as soon as a new print starts, even with preserveAfterPrint", async () => {
        const stale = document.createElement("iframe");
        stale.id = DEFAULT_PRINT_WINDOW_ID;
        document.body.appendChild(stale);
        let resolveBeforePrint!: () => void;
        const onBeforePrint = vi.fn(() => new Promise<void>((resolve) => { resolveBeforePrint = resolve; }));
        const { print } = recordingPrint();

        const result = setup({ print, onBeforePrint, preserveAfterPrint: true });

        act(() => {
            result.current.handlePrint();
        });
        // Removed synchronously, before onBeforePrint has resolved
        expect(stale.isConnected).toBe(false);
        expect(getPrintIframes()).toHaveLength(0);

        await act(async () => {
            resolveBeforePrint();
            await vi.runAllTimersAsync();
        });
        expect(print).toHaveBeenCalledOnce();
        expect(getPrintIframes()).toHaveLength(1);
    });

    it("prints twice with a fresh iframe each time when called twice", async () => {
        const { print, snapshots } = recordingPrint();
        const onAfterPrint = vi.fn();
        const result = setup({ print, onAfterPrint, preserveAfterPrint: true });

        await act(async () => {
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });
        await act(async () => {
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });

        expect(print).toHaveBeenCalledTimes(2);
        expect(onAfterPrint).toHaveBeenCalledTimes(2);
        expect(snapshots[0].iframe).not.toBe(snapshots[1].iframe);
        // Only the latest preserved iframe remains
        expect(getPrintIframes()).toEqual([snapshots[1].iframe]);
    });

    it("prints once, without errors, when called again before the first print starts", async () => {
        const { print, snapshots } = recordingPrint();
        const onAfterPrint = vi.fn();
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const result = setup({ print, onAfterPrint, printDelay: 500 });

        await act(async () => {
            result.current.handlePrint();
            await vi.advanceTimersByTimeAsync(100);
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });

        // The second request replaced the first, which ends silently
        expect(print).toHaveBeenCalledOnce();
        expect(onAfterPrint).toHaveBeenCalledOnce();
        expect(errorSpy).not.toHaveBeenCalled();
        expect(snapshots[0].bodyHTML).toContain("printable content");
        expect(getPrintIframes()).toHaveLength(0);
    });

    it("prints a second time when called while the first print's custom print is still running", async () => {
        const printedIframes: HTMLIFrameElement[] = [];
        const resolvers: (() => void)[] = [];
        const print = vi.fn((iframe: HTMLIFrameElement) => {
            printedIframes.push(iframe);
            return new Promise<void>((resolve) => { resolvers.push(resolve); });
        });
        const onAfterPrint = vi.fn();
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const result = setup({ print, onAfterPrint, printDelay: 0 });

        await act(async () => {
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });
        expect(print).toHaveBeenCalledOnce();

        await act(async () => {
            result.current.handlePrint();
            // The first print finishes after the second has started
            resolvers[0]();
            await vi.runAllTimersAsync();
        });

        // The first print's cleanup must not remove the second print's iframe
        expect(print).toHaveBeenCalledTimes(2);
        expect(printedIframes[1].isConnected).toBe(true);

        await act(async () => {
            resolvers[1]();
            await vi.runAllTimersAsync();
        });
        expect(onAfterPrint).toHaveBeenCalledTimes(2);
        expect(errorSpy).not.toHaveBeenCalled();
        expect(getPrintIframes()).toHaveLength(0);
    });

    it.each([
        { order: "first request's resolves first", resolveOrder: [0, 1] },
        { order: "second request's resolves first", resolveOrder: [1, 0] },
    ])("prints only the latest request when called again while onBeforePrint is pending ($order)", async ({ resolveOrder }) => {
        const { print } = recordingPrint();
        const beforePrintResolvers: (() => void)[] = [];
        const onBeforePrint = vi.fn(() => new Promise<void>((resolve) => { beforePrintResolvers.push(resolve); }));
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const result = setup({ print, onBeforePrint, printDelay: 0, preserveAfterPrint: true });

        await act(async () => {
            result.current.handlePrint();
            result.current.handlePrint();
            resolveOrder.forEach((index) => { beforePrintResolvers[index](); });
            await vi.runAllTimersAsync();
        });

        expect(onBeforePrint).toHaveBeenCalledTimes(2);
        expect(print).toHaveBeenCalledOnce();
        expect(getPrintIframes()).toHaveLength(1);
        expect(errorSpy).not.toHaveBeenCalled();
        // The skipped request says why it did not print
        expect(warnSpy).toHaveBeenCalledExactlyOnceWith([
            expect.stringContaining("a newer print was requested (by this or another `useReactToPrint` hook) while waiting for this request's `onBeforePrint`"),
        ]);
    });

    it("does not warn about a skipped request when suppressErrors is set", async () => {
        const { print } = recordingPrint();
        const onBeforePrint = vi.fn(() => Promise.resolve());
        const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const result = setup({ print, onBeforePrint, printDelay: 0, suppressErrors: true });

        await act(async () => {
            result.current.handlePrint();
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });

        expect(print).toHaveBeenCalledOnce();
        expect(warnSpy).not.toHaveBeenCalled();
    });

    it("lets separate hooks replace each other's pending prints, since they share the print iframe", async () => {
        const first = recordingPrint();
        const second = recordingPrint();
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const firstHook = setup({ print: first.print, printDelay: 500 });
        const secondHook = setup({ print: second.print, printDelay: 500 });

        await act(async () => {
            firstHook.current.handlePrint();
            await vi.advanceTimersByTimeAsync(100);
            secondHook.current.handlePrint();
            await vi.runAllTimersAsync();
        });

        expect(first.print).not.toHaveBeenCalled();
        expect(second.print).toHaveBeenCalledOnce();
        expect(errorSpy).not.toHaveBeenCalled();
    });

    it("skips, with a warning, a request whose onBeforePrint resolves after another hook printed", async () => {
        const first = recordingPrint();
        const second = recordingPrint();
        let resolveBeforePrint!: () => void;
        const onBeforePrint = vi.fn(() => new Promise<void>((resolve) => { resolveBeforePrint = resolve; }));
        const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        // Only the first hook has an onBeforePrint
        const firstHook = setup({ print: first.print, onBeforePrint, printDelay: 0 });
        const secondHook = setup({ print: second.print, printDelay: 0 });

        await act(async () => {
            firstHook.current.handlePrint();
            secondHook.current.handlePrint();
            resolveBeforePrint();
            await vi.runAllTimersAsync();
        });

        expect(first.print).not.toHaveBeenCalled();
        expect(second.print).toHaveBeenCalledOnce();
        expect(warnSpy).toHaveBeenCalledExactlyOnceWith([
            expect.stringContaining("by this or another `useReactToPrint` hook"),
        ]);
    });

    it("mounts the print iframe synchronously when there is no onBeforePrint", () => {
        const print = vi.fn(() => Promise.resolve());
        const result = setup({ print });

        act(() => {
            result.current.handlePrint();
        });

        expect(getPrintIframes()).toHaveLength(1);
        expect(print).not.toHaveBeenCalled();
    });

    it("does not mount the print iframe until onBeforePrint resolves", async () => {
        let resolveBeforePrint!: () => void;
        const onBeforePrint = vi.fn(() => new Promise<void>((resolve) => { resolveBeforePrint = resolve; }));
        const print = vi.fn(() => Promise.resolve());
        const result = setup({ print, onBeforePrint });

        await act(async () => {
            result.current.handlePrint();
            await vi.advanceTimersByTimeAsync(5000);
        });
        expect(getPrintIframes()).toHaveLength(0);
        expect(print).not.toHaveBeenCalled();

        await act(async () => {
            resolveBeforePrint();
            await vi.runAllTimersAsync();
        });
        expect(print).toHaveBeenCalledOnce();
    });

    it("logs the error, and does not print, when onBeforePrint rejects and there is no onPrintError", async () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const print = vi.fn(() => Promise.resolve());
        const error = new Error("no");
        const result = setup({ print, onBeforePrint: () => Promise.reject(error) });

        await act(async () => {
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });

        expect(errorSpy).toHaveBeenCalledExactlyOnceWith(["An error was thrown by the specified `onBeforePrint` function:", error]);
        expect(print).not.toHaveBeenCalled();
        expect(getPrintIframes()).toHaveLength(0);
    });

    it("logs a non-Error onBeforePrint rejection as-is", async () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        const result = setup({ print: vi.fn(() => Promise.resolve()), onBeforePrint: () => Promise.reject("not ready") });

        await act(async () => {
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });

        expect(errorSpy).toHaveBeenCalledExactlyOnceWith(["An error was thrown by the specified `onBeforePrint` function:", "not ready"]);
    });

    it("routes an error thrown synchronously by onBeforePrint to onPrintError, rather than to the caller", async () => {
        const print = vi.fn(() => Promise.resolve());
        const onPrintError = vi.fn();
        const error = new Error("not ready");
        const onBeforePrint = vi.fn((): Promise<void> => { throw error; });
        const result = setup({ print, onBeforePrint, onPrintError });

        await act(async () => {
            expect(() => { result.current.handlePrint(); }).not.toThrow();
            // Still called synchronously
            expect(onBeforePrint).toHaveBeenCalledOnce();
            await vi.runAllTimersAsync();
        });

        expect(onPrintError).toHaveBeenCalledExactlyOnceWith("onBeforePrint", error);
        expect(print).not.toHaveBeenCalled();
        expect(getPrintIframes()).toHaveLength(0);
    });

    it("logs an error thrown synchronously by onBeforePrint when there is no onPrintError", async () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const print = vi.fn(() => Promise.resolve());
        const error = new Error("not ready");
        const result = setup({ print, onBeforePrint: (): Promise<void> => { throw error; } });

        await act(async () => {
            expect(() => { result.current.handlePrint(); }).not.toThrow();
            await vi.runAllTimersAsync();
        });

        expect(errorSpy).toHaveBeenCalledExactlyOnceWith(["An error was thrown by the specified `onBeforePrint` function:", error]);
        expect(print).not.toHaveBeenCalled();
    });

    // Vitest fails the run on an unhandled rejection, so these tests also check that none occurs
    it("keeps passing an error from the optional-content callback to onPrintError after onBeforePrint resolves", async () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const onPrintError = vi.fn();
        const print = vi.fn(() => Promise.resolve());
        const error = new Error("content failed");
        const result = setup({ print, onBeforePrint: () => Promise.resolve(), onPrintError });

        await act(async () => {
            result.current.handlePrint(() => { throw error; });
            await vi.runAllTimersAsync();
        });

        expect(onPrintError).toHaveBeenCalledExactlyOnceWith("onBeforePrint", error);
        expect(errorSpy).not.toHaveBeenCalled();
        expect(print).not.toHaveBeenCalled();
    });

    it("logs an error from the optional-content callback as a preparation error, not an onBeforePrint error", async () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const print = vi.fn(() => Promise.resolve());
        const error = new Error("content failed");
        const result = setup({ print, onBeforePrint: () => Promise.resolve() });

        await act(async () => {
            result.current.handlePrint(() => { throw error; });
            await vi.runAllTimersAsync();
        });

        expect(errorSpy).toHaveBeenCalledExactlyOnceWith(["An error was thrown while preparing the content to print, after `onBeforePrint` resolved:", error]);
        expect(print).not.toHaveBeenCalled();
    });

    it("does not log an error from the optional-content callback when suppressErrors is set", async () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const result = setup({
            print: vi.fn(() => Promise.resolve()),
            onBeforePrint: () => Promise.resolve(),
            suppressErrors: true,
        });

        await act(async () => {
            result.current.handlePrint(() => { throw new Error("content failed"); });
            await vi.runAllTimersAsync();
        });

        expect(errorSpy).not.toHaveBeenCalled();
    });

    it.each([
        { source: "an onBeforePrint rejection", onBeforePrint: () => Promise.reject(new Error("not ready")), content: undefined },
        {
            source: "an optional-content callback error",
            onBeforePrint: () => Promise.resolve(),
            content: () => { throw new Error("content failed"); },
        },
    ].flatMap((testCase) => [
        { ...testCase, failure: "an error thrown", makeHandler: (handlerError: Error) => () => { throw handlerError; } },
        { ...testCase, failure: "a promise rejected", makeHandler: (handlerError: Error) => () => Promise.reject(handlerError) },
    ]))("logs $failure by onPrintError while it handles $source, calling it only once", async ({ onBeforePrint, content, makeHandler }) => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const handlerError = new Error("onPrintError failed");
        const onPrintError = vi.fn(makeHandler(handlerError));
        // Consumers can pass a promise-returning `onPrintError`, despite its `void` return type
        // eslint-disable-next-line @typescript-eslint/no-misused-promises
        const result = setup({ print: vi.fn(() => Promise.resolve()), onBeforePrint, onPrintError });

        await act(async () => {
            result.current.handlePrint(content);
            await vi.runAllTimersAsync();
        });

        expect(onPrintError).toHaveBeenCalledOnce();
        expect(errorSpy).toHaveBeenCalledExactlyOnceWith(["An error was thrown by the specified `onPrintError` function:", handlerError]);
    });

    it("does not log an error thrown by onPrintError when suppressErrors is set", async () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const onPrintError = vi.fn(() => { throw new Error("onPrintError failed"); });
        const result = setup({
            print: vi.fn(() => Promise.resolve()),
            onBeforePrint: () => Promise.reject(new Error("not ready")),
            onPrintError,
            suppressErrors: true,
        });

        await act(async () => {
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });

        expect(onPrintError).toHaveBeenCalledOnce();
        expect(errorSpy).not.toHaveBeenCalled();
    });

    it("logs a non-Error thrown by the optional-content callback as-is, and wraps it for onPrintError", async () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const onPrintError = vi.fn();
        // eslint-disable-next-line @typescript-eslint/only-throw-error
        const content = () => { throw "content failed"; };
        const options = { print: vi.fn(() => Promise.resolve()), onBeforePrint: () => Promise.resolve() };
        const withoutHandler = setup(options);
        const withHandler = setup({ ...options, onPrintError });

        await act(async () => {
            withoutHandler.current.handlePrint(content);
            await vi.runAllTimersAsync();
        });
        await act(async () => {
            withHandler.current.handlePrint(content);
            await vi.runAllTimersAsync();
        });

        expect(errorSpy).toHaveBeenCalledExactlyOnceWith(["An error was thrown while preparing the content to print, after `onBeforePrint` resolved:", "content failed"]);
        expect(onPrintError).toHaveBeenCalledExactlyOnceWith("onBeforePrint", expect.any(Error));
    });

    it("logs, rather than leaving unhandled, an unexpected error while handling an onBeforePrint path", async () => {
        // The only way to reach the final safety net is for the logging itself to throw
        const loggerError = new Error("console.error failed");
        const errorSpy = vi.spyOn(console, "error")
            .mockImplementationOnce(() => { throw loggerError; })
            .mockImplementation(() => undefined);
        const result = setup({ print: vi.fn(() => Promise.resolve()), onBeforePrint: () => Promise.reject(new Error("not ready")) });

        await act(async () => {
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });

        expect(errorSpy).toHaveBeenCalledTimes(2);
        expect(errorSpy).toHaveBeenLastCalledWith([expect.stringContaining("An unexpected error occurred while printing."), loggerError]);
    });

    it("lets an error from the optional-content callback reach the caller when there is no onBeforePrint", () => {
        const onPrintError = vi.fn();
        const error = new Error("content failed");
        const result = setup({ print: vi.fn(() => Promise.resolve()), onPrintError });

        expect(() => { result.current.handlePrint(() => { throw error; }); }).toThrow(error);
        expect(onPrintError).not.toHaveBeenCalled();
    });

    it("does not log an onBeforePrint rejection when suppressErrors is set", async () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const print = vi.fn(() => Promise.resolve());
        const result = setup({ print, onBeforePrint: () => Promise.reject(new Error("no")), suppressErrors: true });

        await act(async () => {
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });

        expect(errorSpy).not.toHaveBeenCalled();
        expect(print).not.toHaveBeenCalled();
    });

    it("applies printIframeProps to the print iframe", async () => {
        const { print, snapshots } = recordingPrint();
        const result = setup({
            print,
            printIframeProps: { width: 800, height: "600", allow: "fullscreen", referrerPolicy: "no-referrer" },
        });

        await act(async () => {
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });

        const { iframe } = snapshots[0];
        expect(iframe.width).toBe("800");
        expect(iframe.height).toBe("600");
        expect(iframe.allow).toBe("fullscreen");
        expect(iframe.referrerPolicy).toBe("no-referrer");
    });

    it("copies global styles into the print iframe by default", async () => {
        const style = document.createElement("style");
        style.textContent = "div { color: red; }";
        document.head.appendChild(style);
        const { print, snapshots } = recordingPrint();
        const result = setup({ print });

        await act(async () => {
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });

        expect(snapshots[0].headHTML).toContain('<style id="react-to-print-0">div { color: red; }');
    });

    it("does not copy global styles when ignoreGlobalStyles is set", async () => {
        const style = document.createElement("style");
        style.textContent = "div { color: red; }";
        document.head.appendChild(style);
        const { print, snapshots } = recordingPrint();
        const result = setup({ print, ignoreGlobalStyles: true });

        await act(async () => {
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });

        expect(snapshots[0].headHTML).not.toContain("react-to-print-0");
        expect(snapshots[0].headHTML).not.toContain("color: red");
    });

    it("passes bodyClass, pageStyle and nonce through to the print document", async () => {
        const { print, snapshots } = recordingPrint();
        const result = setup({ print, bodyClass: "one two", pageStyle: "@page { size: A5; }", nonce: "n0nce", preserveAfterPrint: true });

        await act(async () => {
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });

        const doc = snapshots[0].iframe.contentDocument!;
        expect(Array.from(doc.body.classList)).toEqual(["one", "two"]);
        expect(doc.head.getAttribute("nonce")).toBe("n0nce");
        const pageStyle = doc.head.querySelector("style")!;
        expect(pageStyle.textContent).toBe("@page { size: A5; }");
        expect(pageStyle.getAttribute("nonce")).toBe("n0nce");
    });

    it("uses the iframe's native print, with documentTitle, when no custom print is given", async () => {
        // Desktop, so onAfterPrint is not deferred by the mobile workaround
        vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (X11; Linux x86_64) Chrome/126.0");
        document.title = "Host";
        const titlesDuringPrint: string[] = [];
        const nativePrint = vi.fn();
        // Stub `print`/`focus` on the print iframe's window as soon as it is attached
        const realAppendChild = document.body.appendChild.bind(document.body);
        vi.spyOn(document.body, "appendChild").mockImplementation(<T extends Node>(node: T): T => {
            const appended = realAppendChild(node);
            if (node instanceof HTMLIFrameElement && node.id === DEFAULT_PRINT_WINDOW_ID) {
                const contentWindow = node.contentWindow!;
                contentWindow.focus = () => undefined;
                contentWindow.print = () => {
                    nativePrint();
                    titlesDuringPrint.push(document.title, node.contentDocument!.title);
                };
            }
            return appended;
        });
        const onAfterPrint = vi.fn();
        const result = setup({ documentTitle: () => "My Report", onAfterPrint });

        await act(async () => {
            result.current.handlePrint();
            await vi.runAllTimersAsync();
        });

        expect(nativePrint).toHaveBeenCalledOnce();
        expect(titlesDuringPrint).toEqual(["My Report", "My Report"]);
        expect(document.title).toBe("Host");
        expect(onAfterPrint).toHaveBeenCalledOnce();
        expect(getPrintIframes()).toHaveLength(0);
    });
});
