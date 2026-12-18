import { afterEach, describe, expect, it, vi } from "vitest";

import { getContentNode } from "./getContentNode";

describe("getContentNode", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("returns the result of the optional-content callback when provided", () => {
        const node = document.createElement("div");
        const result = getContentNode({ optionalContent: () => node });
        expect(result).toBe(node);
    });

    it("returns `contentRef.current` when no optional content is given", () => {
        const node = document.createElement("div");
        const result = getContentNode({ contentRef: { current: node } });
        expect(result).toBe(node);
    });

    it("prefers optional content over contentRef, and warns about the conflict", () => {
        const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const optionalNode = document.createElement("section");
        const refNode = document.createElement("div");

        const result = getContentNode({
            contentRef: { current: refNode },
            optionalContent: () => optionalNode,
        });

        expect(result).toBe(optionalNode);
        expect(warnSpy).toHaveBeenCalled();
    });

    it("does not warn about the contentRef/optional-content conflict when suppressErrors is set", () => {
        const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const optionalNode = document.createElement("section");

        const result = getContentNode({
            contentRef: { current: document.createElement("div") },
            optionalContent: () => optionalNode,
            suppressErrors: true,
        });

        expect(result).toBe(optionalNode);
        expect(warnSpy).not.toHaveBeenCalled();
    });

    it("returns undefined and logs an error when neither source is provided", () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const result = getContentNode({});
        expect(result).toBeUndefined();
        expect(errorSpy).toHaveBeenCalled();
    });
    it("ignores a non-function optional content (an event) and uses contentRef without warning", () => {
        const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const node = document.createElement("div");
        const fakeEvent = { type: "click" } as unknown as React.UIEvent;

        const result = getContentNode({ contentRef: { current: node }, optionalContent: fakeEvent });

        expect(result).toBe(node);
        expect(warnSpy).not.toHaveBeenCalled();
    });

    it("returns null (without logging) when contentRef is provided but not yet attached", () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const result = getContentNode({ contentRef: { current: null } });
        expect(result).toBeNull();
        expect(errorSpy).not.toHaveBeenCalled();
    });

    it("does not log when neither source is provided and suppressErrors is set", () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        expect(getContentNode({ suppressErrors: true })).toBeUndefined();
        expect(errorSpy).not.toHaveBeenCalled();
    });
});
