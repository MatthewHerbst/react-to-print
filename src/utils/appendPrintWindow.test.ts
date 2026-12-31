import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { appendPrintWindow } from "./appendPrintWindow";
import { handlePrintWindowOnLoad } from "./handlePrintWindowOnLoad";
import type { HandlePrintWindowOnLoadData } from "./handlePrintWindowOnLoad";
import type { UseReactToPrintOptions } from "../types/UseReactToPrintOptions";

vi.mock("./handlePrintWindowOnLoad", () => ({ handlePrintWindowOnLoad: vi.fn() }));

const handlePrintWindowOnLoadMock = vi.mocked(handlePrintWindowOnLoad);

function makeData(): HandlePrintWindowOnLoadData {
    const contentNode = document.createElement("div");
    return {
        contentNode,
        clonedContentNode: contentNode.cloneNode(true),
        clonedImgNodes: [],
        clonedVideoNodes: [],
        clonedVideoNodesWithFailedSources: new Set(),
        numResourcesToLoad: 0,
        originalCanvasNodes: [],
    };
}

describe("appendPrintWindow", () => {
    beforeEach(() => {
        handlePrintWindowOnLoadMock.mockClear();
        document.body.innerHTML = "";
    });

    afterEach(() => {
        vi.restoreAllMocks();
        document.body.innerHTML = "";
    });

    it("appends the print window to document.body", () => {
        const iframe = document.createElement("iframe");

        appendPrintWindow(iframe, makeData(), {});

        expect(iframe.parentNode).toBe(document.body);
        expect(document.body.lastChild).toBe(iframe);
    });

    it("installs an onload handler before appending, so the load is never missed", () => {
        const iframe = document.createElement("iframe");
        const appendSpy = vi.spyOn(document.body, "appendChild");
        let onloadAtAppend: unknown;
        appendSpy.mockImplementation(function (this: HTMLElement, node) {
            onloadAtAppend = (node as HTMLIFrameElement).onload;
            return HTMLElement.prototype.appendChild.call(this, node);
        });

        appendPrintWindow(iframe, makeData(), {});

        expect(typeof onloadAtAppend).toBe("function");
    });

    it("delegates to handlePrintWindowOnLoad with the iframe, data and options once the iframe loads", async () => {
        const iframe = document.createElement("iframe");
        const data = makeData();
        const options: UseReactToPrintOptions = { bodyClass: "x", nonce: "n" };

        appendPrintWindow(iframe, data, options);

        // Whether `load` fires during append or later depends on the environment, so wait for it
        await vi.waitFor(() => {
            expect(handlePrintWindowOnLoadMock).toHaveBeenCalledOnce();
        });
        expect(handlePrintWindowOnLoadMock).toHaveBeenCalledWith(iframe, data, options);
        expect(handlePrintWindowOnLoadMock.mock.calls[0][1]).toBe(data);
        expect(handlePrintWindowOnLoadMock.mock.calls[0][2]).toBe(options);
    });

    it("handles a load that fires synchronously during append", () => {
        // Browsers (and jsdom) fire `load` synchronously when an `about:blank` iframe is
        // inserted. That load must not be missed, which is why `onload` is set before appending.
        const iframe = document.createElement("iframe");
        const data = makeData();

        appendPrintWindow(iframe, data, {});

        expect(handlePrintWindowOnLoadMock).toHaveBeenCalledOnce();
        expect(handlePrintWindowOnLoadMock).toHaveBeenCalledWith(iframe, data, {});
    });

    it("waits for a load that fires after append, as `srcdoc` iframes do in browsers", () => {
        const iframe = document.createElement("iframe");
        const data = makeData();
        // Insert without triggering jsdom's synchronous about:blank load, so the load can be
        // delivered later, the way a real browser loads the library's `srcdoc` document
        vi.spyOn(document.body, "appendChild").mockImplementation((node) => node);

        appendPrintWindow(iframe, data, {});
        expect(handlePrintWindowOnLoadMock).not.toHaveBeenCalled();

        iframe.dispatchEvent(new Event("load"));
        expect(handlePrintWindowOnLoadMock).toHaveBeenCalledExactlyOnceWith(iframe, data, {});
    });
});
