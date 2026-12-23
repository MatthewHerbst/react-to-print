import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { cloneShadowRoots, copyAdoptedStyleSheets } from "./clone";

/**
 * Most tests nest the shadow host inside the passed root, mirroring the common case where the root
 * is the print container and hosts live within it. These helpers build that shape. The root itself
 * may also be a host, which has its own test.
 */
function makeSourceWithShadowHost(shadowInnerHTML: string): {
    root: HTMLDivElement;
    host: HTMLDivElement;
} {
    const root = document.createElement("div");
    const host = document.createElement("div");
    root.appendChild(host);
    host.attachShadow({ mode: "open" }).innerHTML = shadowInnerHTML;
    return { root, host };
}

/** A structural clone of the source root - which does NOT carry shadow roots, as in real usage. */
function makeTargetClone(sourceRoot: HTMLElement): HTMLElement {
    return sourceRoot.cloneNode(true) as HTMLElement;
}

describe("cloneShadowRoots", () => {
    it("copies the shadow root of a root node that is itself a shadow host", () => {
        const host = document.createElement("div");
        host.attachShadow({ mode: "open" }).innerHTML = "<span>root host content</span>";
        const target = host.cloneNode(true) as HTMLElement;

        cloneShadowRoots(host, target, false);

        expect(target.shadowRoot?.innerHTML).toBe("<span>root host content</span>");
    });

    it("copies shadow root content from source to target", () => {
        const { root } = makeSourceWithShadowHost("<span>shadow content</span>");
        const target = makeTargetClone(root);

        cloneShadowRoots(root, target, false);

        const copiedHost = target.querySelector("div");
        expect(copiedHost?.shadowRoot).not.toBeNull();
        expect(copiedHost?.shadowRoot?.innerHTML).toContain("shadow content");
    });

    it("recursively copies nested shadow roots", () => {
        const root = document.createElement("div");
        const outerHost = document.createElement("div");
        root.appendChild(outerHost);
        const outerShadow = outerHost.attachShadow({ mode: "open" });
        const innerHost = document.createElement("div");
        outerShadow.appendChild(innerHost);
        innerHost.attachShadow({ mode: "open" }).innerHTML = "<p>deeply nested</p>";

        const target = makeTargetClone(root);

        cloneShadowRoots(root, target, false);

        const copiedOuterHost = target.querySelector("div");
        const copiedInnerHost = copiedOuterHost?.shadowRoot?.querySelector("div");
        expect(copiedInnerHost?.shadowRoot?.innerHTML).toContain("deeply nested");
    });

    it("logs and bails out when source/target structures diverge", () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

        const { root } = makeSourceWithShadowHost("<span>content</span>");
        const target = makeTargetClone(root);
        // Make the structures diverge after cloning so element counts differ
        root.appendChild(document.createElement("p"));

        cloneShadowRoots(root, target, false);

        expect(errorSpy).toHaveBeenCalled();
        const copiedHost = target.querySelector("div");
        expect(copiedHost?.shadowRoot ?? null).toBeNull();

        errorSpy.mockRestore();
    });
});

describe("cloneShadowRoots (additional cases)", () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it("is a no-op for Text nodes, which cannot host or contain shadow roots", () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const source = document.createTextNode("text");
        const target = source.cloneNode(true);

        expect(() => {
            cloneShadowRoots(source, target, false);
        }).not.toThrow();
        expect(errorSpy).not.toHaveBeenCalled();
    });

    it("does not log when structures diverge and suppressErrors is set", () => {
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

        const { root } = makeSourceWithShadowHost("<span>content</span>");
        const target = makeTargetClone(root);
        root.appendChild(document.createElement("p"));

        cloneShadowRoots(root, target, true);

        expect(errorSpy).not.toHaveBeenCalled();
    });

    it("preserves the shadow root mode and copies every host", () => {
        const root = document.createElement("div");
        const first = document.createElement("div");
        const second = document.createElement("span");
        root.append(first, second);
        first.attachShadow({ mode: "open" }).innerHTML = "<i>one</i>";
        second.attachShadow({ mode: "open" }).innerHTML = "<i>two</i>";
        const target = makeTargetClone(root);

        cloneShadowRoots(root, target, false);

        expect(target.querySelector("div")?.shadowRoot?.mode).toBe("open");
        expect(target.querySelector("div")?.shadowRoot?.innerHTML).toBe("<i>one</i>");
        expect(target.querySelector("span")?.shadowRoot?.innerHTML).toBe("<i>two</i>");
    });

    it("cannot copy closed shadow roots, since they are not reachable via `shadowRoot`", () => {
        const root = document.createElement("div");
        const host = document.createElement("div");
        root.appendChild(host);
        host.attachShadow({ mode: "closed" }).innerHTML = "<i>hidden</i>";
        const target = makeTargetClone(root);

        cloneShadowRoots(root, target, false);

        // A closed root reports `shadowRoot === null`, so nothing is attached to the copy
        const copiedHost = target.querySelector("div")!;
        expect(() => copiedHost.attachShadow({ mode: "open" })).not.toThrow();
    });

    it("leaves a tree without shadow roots untouched", () => {
        const root = document.createElement("div");
        root.innerHTML = "<p><span>plain</span></p>";
        const target = makeTargetClone(root);

        cloneShadowRoots(root, target, false);

        expect(target.innerHTML).toBe("<p><span>plain</span></p>");
        expect(target.querySelector("p")?.shadowRoot ?? null).toBeNull();
    });

    it("hands each shadow root's adoptedStyleSheets to copyAdoptedStyleSheets", () => {
        // jsdom 29 does not implement `ShadowRoot.adoptedStyleSheets` (only `Document`'s), so this
        // uses an expando to verify the wiring: the copied shadow root receives reconstructed
        // sheets. Real-browser coverage of shadow-root sheets lives in the Playwright suite.
        const { root, host } = makeSourceWithShadowHost("<span>styled</span>");
        const sheet = new CSSStyleSheet();
        sheet.replaceSync("span { color: purple; }");
        Object.defineProperty(host.shadowRoot!, "adoptedStyleSheets", { value: [sheet], writable: true });
        const target = makeTargetClone(root);

        cloneShadowRoots(root, target, false);

        const copiedSheets = target.querySelector("div")!.shadowRoot!.adoptedStyleSheets as CSSStyleSheet[] | undefined;
        expect(copiedSheets).toHaveLength(1);
        expect(copiedSheets![0]).not.toBe(sheet);
        expect(copiedSheets![0].cssRules[0].cssText).toBe("span { color: purple; }");
    });
});

/**
 * jsdom 29 supports `new CSSStyleSheet()`, `replaceSync`, `disabled`, and
 * `Document.adoptedStyleSheets` (but not `ShadowRoot.adoptedStyleSheets`). Its `CSSStyleSheet`
 * constructor ignores the `media`/`disabled` options, and it does not enforce the browser rule
 * that a constructed sheet may only be adopted by the document that created it.
 */
describe("copyAdoptedStyleSheets", () => {
    let iframe: HTMLIFrameElement;
    let targetDoc: Document;

    function makeSheet(cssText: string): CSSStyleSheet {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(cssText);
        return sheet;
    }

    beforeEach(() => {
        iframe = document.createElement("iframe");
        document.body.appendChild(iframe);
        targetDoc = iframe.contentDocument!;
    });

    afterEach(() => {
        vi.restoreAllMocks();
        document.adoptedStyleSheets = [];
        iframe.remove();
    });

    it("reconstructs every sheet in the target document's realm, preserving order and rules", () => {
        const first = makeSheet("p { color: red; } @media print { .x { display: none; } }");
        const second = makeSheet("h1 { margin: 0px; }");
        document.adoptedStyleSheets = [first, second];

        copyAdoptedStyleSheets(document, targetDoc, targetDoc, false);

        const copied = targetDoc.adoptedStyleSheets;
        expect(copied).toHaveLength(2);
        // New objects created by the target window's constructor, never the originals
        const TargetCSSStyleSheet = (targetDoc.defaultView as unknown as typeof globalThis).CSSStyleSheet;
        copied.forEach((sheet) => {
            expect(sheet).toBeInstanceOf(TargetCSSStyleSheet);
            expect(sheet).not.toBeInstanceOf(CSSStyleSheet);
        });
        expect(Array.from(copied[0].cssRules).map((rule) => rule.cssText)).toEqual(
            Array.from(first.cssRules).map((rule) => rule.cssText),
        );
        expect(copied[0].cssRules).toHaveLength(2);
        expect(copied[1].cssRules[0].cssText).toBe("h1 { margin: 0px; }");
        // The source is untouched
        expect(document.adoptedStyleSheets).toEqual([first, second]);
    });

    it("copies the disabled state", () => {
        const enabled = makeSheet("a { color: red; }");
        const disabled = makeSheet("b { color: blue; }");
        disabled.disabled = true;
        document.adoptedStyleSheets = [enabled, disabled];

        copyAdoptedStyleSheets(document, targetDoc, targetDoc, false);

        expect(targetDoc.adoptedStyleSheets.map((sheet) => sheet.disabled)).toEqual([false, true]);
    });

    it("passes the source sheet's media to the new sheet", () => {
        const source = makeSheet("a { color: red; }");
        source.media.mediaText = "print";
        document.adoptedStyleSheets = [source];

        // jsdom's constructor ignores `options.media`, so capture what the library passes and apply
        // it the way a browser would
        const targetWindow = targetDoc.defaultView as unknown as typeof globalThis;
        const RealCSSStyleSheet = targetWindow.CSSStyleSheet;
        const receivedOptions: (CSSStyleSheetInit | undefined)[] = [];
        class RecordingCSSStyleSheet extends RealCSSStyleSheet {
            constructor(options?: CSSStyleSheetInit) {
                super(options);
                receivedOptions.push(options);
                if (typeof options?.media === "string") {
                    this.media.mediaText = options.media;
                }
            }
        }
        Object.defineProperty(targetWindow, "CSSStyleSheet", { value: RecordingCSSStyleSheet, configurable: true, writable: true });

        copyAdoptedStyleSheets(document, targetDoc, targetDoc, false);

        expect(receivedOptions).toEqual([{ media: "print" }]);
        expect(targetDoc.adoptedStyleSheets[0].media.mediaText).toBe("print");
    });

    it("is a no-op (leaving the target untouched) when the source has no adopted sheets", () => {
        const existing = new (targetDoc.defaultView as unknown as typeof globalThis).CSSStyleSheet();
        targetDoc.adoptedStyleSheets = [existing];
        document.adoptedStyleSheets = [];

        copyAdoptedStyleSheets(document, targetDoc, targetDoc, false);

        expect(targetDoc.adoptedStyleSheets).toEqual([existing]);
    });

    it("is a no-op when the source does not support adoptedStyleSheets", () => {
        const existing = new (targetDoc.defaultView as unknown as typeof globalThis).CSSStyleSheet();
        targetDoc.adoptedStyleSheets = [existing];
        const unsupportedSource = {} as DocumentOrShadowRoot;

        expect(() => { copyAdoptedStyleSheets(unsupportedSource, targetDoc, targetDoc, false); }).not.toThrow();
        expect(targetDoc.adoptedStyleSheets).toEqual([existing]);
    });

    it("is a no-op when the target document has no window (so no CSSStyleSheet constructor)", () => {
        document.adoptedStyleSheets = [makeSheet("a { color: red; }")];
        const windowlessDoc = document.implementation.createHTMLDocument("windowless");
        expect(windowlessDoc.defaultView).toBeNull();
        const setter = vi.fn();
        Object.defineProperty(windowlessDoc, "adoptedStyleSheets", { get: () => [], set: setter });

        expect(() => { copyAdoptedStyleSheets(document, windowlessDoc, windowlessDoc, false); }).not.toThrow();

        expect(setter).not.toHaveBeenCalled();
    });

    it("warns about and skips a sheet that cannot be copied, keeping the others", () => {
        const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const broken = makeSheet("a { color: red; }");
        Object.defineProperty(broken, "cssRules", {
            get() {
                throw new Error("cannot read rules");
            },
        });
        const good = makeSheet("b { color: blue; }");
        document.adoptedStyleSheets = [broken, good];

        copyAdoptedStyleSheets(document, targetDoc, targetDoc, false);

        expect(targetDoc.adoptedStyleSheets).toHaveLength(1);
        expect(targetDoc.adoptedStyleSheets[0].cssRules[0].cssText).toBe("b { color: blue; }");
        expect(warnSpy).toHaveBeenCalledExactlyOnceWith([
            "`react-to-print` was unable to copy a constructable stylesheet and will skip it.",
            broken,
            "Original error: cannot read rules",
        ]);
    });

    it("warns when the target fails to parse/replace a sheet", () => {
        const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        document.adoptedStyleSheets = [makeSheet("a { color: red; }")];
        const TargetCSSStyleSheet = (targetDoc.defaultView as unknown as typeof globalThis).CSSStyleSheet;
        vi.spyOn(TargetCSSStyleSheet.prototype, "replaceSync").mockImplementation(() => {
            throw new Error("replaceSync failed");
        });

        copyAdoptedStyleSheets(document, targetDoc, targetDoc, false);

        expect(targetDoc.adoptedStyleSheets).toEqual([]);
        expect(warnSpy).toHaveBeenCalledOnce();
        expect((warnSpy.mock.calls[0][0] as unknown[])[2]).toBe("Original error: replaceSync failed");
    });

    it("does not warn when suppressErrors is set, but still skips the broken sheet", () => {
        const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
        const broken = makeSheet("a { color: red; }");
        Object.defineProperty(broken, "cssRules", {
            get() {
                throw new Error("cannot read rules");
            },
        });
        document.adoptedStyleSheets = [broken];

        copyAdoptedStyleSheets(document, targetDoc, targetDoc, true);

        expect(targetDoc.adoptedStyleSheets).toEqual([]);
        expect(warnSpy).not.toHaveBeenCalled();
        expect(errorSpy).not.toHaveBeenCalled();
    });
});
