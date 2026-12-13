import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_PRINT_WINDOW_ID } from "../consts";
import { generatePrintWindow } from "./generatePrintWindow";

/** jsdom has no layout (client sizes are 0), so give the document a distinct, realistic size */
function stubViewport(width: number, height: number) {
    vi.spyOn(document.documentElement, "clientWidth", "get").mockReturnValue(width);
    vi.spyOn(document.documentElement, "clientHeight", "get").mockReturnValue(height);
}

describe("generatePrintWindow", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("creates an absolutely-positioned iframe with the expected id and DOCTYPE", () => {
        const iframe = generatePrintWindow(undefined);

        expect(iframe.tagName).toBe("IFRAME");
        expect(iframe.id).toBe(DEFAULT_PRINT_WINDOW_ID);
        expect(iframe.style.position).toBe("absolute");
        expect(iframe.srcdoc).toBe("<!DOCTYPE html>");
    });

    it("places the iframe fully off-screen, so it never flashes on the page", () => {
        stubViewport(1024, 768);
        const iframe = generatePrintWindow(undefined);
        // Moved further than its own size up and to the left
        expect(iframe.style.top).toBe("-868px");
        expect(iframe.style.left).toBe("-1124px");
    });

    it("defaults width/height to the document's client size", () => {
        stubViewport(1024, 768);
        const iframe = generatePrintWindow(undefined);
        expect(iframe.width).toBe("1024px");
        expect(iframe.height).toBe("768px");
    });

    it("uses printIframeProps width/height when provided", () => {
        stubViewport(1024, 768);
        const iframe = generatePrintWindow({ width: 800, height: "600" });
        expect(iframe.width).toBe("800");
        expect(iframe.height).toBe("600");
    });

    it("applies security-related iframe props", () => {
        const iframe = generatePrintWindow({
            allow: "fullscreen",
            referrerPolicy: "no-referrer",
            sandbox: "allow-same-origin",
        });
        expect(iframe.allow).toBe("fullscreen");
        expect(iframe.referrerPolicy).toBe("no-referrer");
        expect(String(iframe.sandbox)).toContain("allow-same-origin");
    });

    it("ignores an empty `allow` value", () => {
        // "" is not a meaningful `allow` value, so it should be left unset
        const iframe = generatePrintWindow({ allow: "" });
        expect(iframe.allow).toBeFalsy();
    });
});
