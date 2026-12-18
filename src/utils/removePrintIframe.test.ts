import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { DEFAULT_PRINT_WINDOW_ID } from "../consts";
import { removePreviousPrintIframe, removePrintIframe, wasReplacedByNewerPrint } from "./removePrintIframe";

function addPrintIframe(): HTMLIFrameElement {
    const iframe = document.createElement("iframe");
    iframe.id = DEFAULT_PRINT_WINDOW_ID;
    document.body.appendChild(iframe);
    return iframe;
}

describe("removePrintIframe", () => {
    beforeEach(() => {
        document.body.innerHTML = "";
    });

    afterEach(() => {
        document.body.innerHTML = "";
    });

    it("removes the given print iframe when preserveAfterPrint is falsy", () => {
        const iframe = addPrintIframe();
        removePrintIframe(iframe, false);
        expect(iframe.isConnected).toBe(false);
    });

    it("keeps the print iframe when preserveAfterPrint is true", () => {
        const iframe = addPrintIframe();
        removePrintIframe(iframe, true);
        expect(iframe.isConnected).toBe(true);
    });

    it("never removes a different print iframe, such as a newer print's", () => {
        const finished = addPrintIframe();
        finished.remove();
        const newer = addPrintIframe();

        removePrintIframe(finished, false);

        expect(newer.isConnected).toBe(true);
        expect(document.getElementById(DEFAULT_PRINT_WINDOW_ID)).toBe(newer);
    });

    it("does not mark an iframe it removes as replaced", () => {
        const iframe = addPrintIframe();
        removePrintIframe(iframe, false);
        expect(wasReplacedByNewerPrint(iframe)).toBe(false);
    });
});

describe("removePreviousPrintIframe", () => {
    beforeEach(() => {
        document.body.innerHTML = "";
    });

    afterEach(() => {
        document.body.innerHTML = "";
    });

    it("removes the existing print iframe and marks it as replaced", () => {
        const previous = addPrintIframe();

        removePreviousPrintIframe();

        expect(previous.isConnected).toBe(false);
        expect(wasReplacedByNewerPrint(previous)).toBe(true);
    });

    it("is a no-op when there is no print iframe", () => {
        expect(() => { removePreviousPrintIframe(); }).not.toThrow();
    });

    it("does not touch or mark other iframes", () => {
        const other = document.createElement("iframe");
        document.body.appendChild(other);

        removePreviousPrintIframe();

        expect(other.isConnected).toBe(true);
        expect(wasReplacedByNewerPrint(other)).toBe(false);
    });
});
