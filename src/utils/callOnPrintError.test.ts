import { afterEach, describe, expect, it, vi } from "vitest";

import { callOnPrintError } from "./callOnPrintError";

const MESSAGE = "An error was thrown by the specified `onPrintError` function:";

/** Lets the promise chain inside `callOnPrintError` settle */
function flushPromises() {
    return new Promise((resolve) => setTimeout(resolve, 0));
}

describe("callOnPrintError", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("passes the location and error to onPrintError, and logs nothing when it returns", async () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const onPrintError = vi.fn();
        const error = new Error("printer on fire");

        callOnPrintError(onPrintError, "print", error, false);
        await flushPromises();

        expect(onPrintError).toHaveBeenCalledExactlyOnceWith("print", error);
        expect(errorSpy).not.toHaveBeenCalled();
    });

    it("logs nothing when onPrintError returns a promise that resolves", async () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const onPrintError = vi.fn(() => Promise.resolve());

        callOnPrintError(onPrintError, "print", new Error("printer on fire"), false);
        await flushPromises();

        expect(onPrintError).toHaveBeenCalledOnce();
        expect(errorSpy).not.toHaveBeenCalled();
    });

    it.each([
        ["throws", (handlerError: Error) => () => { throw handlerError; }],
        ["returns a promise that rejects", (handlerError: Error) => () => Promise.reject(handlerError)],
    ])("logs the error when onPrintError %s", async (_label, makeHandler) => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const handlerError = new Error("onPrintError failed");

        callOnPrintError(makeHandler(handlerError), "onBeforePrint", new Error("not ready"), false);
        await flushPromises();

        expect(errorSpy).toHaveBeenCalledExactlyOnceWith([MESSAGE, handlerError]);
    });

    it("logs a non-Error rejection as-is", async () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        callOnPrintError(() => Promise.reject("just a string"), "print", new Error("printer on fire"), false);
        await flushPromises();

        expect(errorSpy).toHaveBeenCalledExactlyOnceWith([MESSAGE, "just a string"]);
    });

    it("does not log when suppressErrors is set", async () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const onPrintError = vi.fn(() => Promise.reject(new Error("onPrintError failed")));

        callOnPrintError(onPrintError, "print", new Error("printer on fire"), true);
        await flushPromises();

        expect(onPrintError).toHaveBeenCalledOnce();
        expect(errorSpy).not.toHaveBeenCalled();
    });
});
