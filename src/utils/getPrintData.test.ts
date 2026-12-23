import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getPrintData } from "./getPrintData";

function makeContent(html: string): HTMLDivElement {
    const node = document.createElement("div");
    node.innerHTML = html;
    return node;
}

describe("getPrintData", () => {
    beforeEach(() => {
        document.head.innerHTML = "";
    });

    afterEach(() => {
        vi.restoreAllMocks();
        document.head.innerHTML = "";
    });

    it("returns undefined when there is no content node", () => {
        const result = getPrintData(undefined, {});
        expect(result).toBeUndefined();
    });

    it("clones the content node rather than returning the original", () => {
        const node = makeContent("<p>hello</p>");
        const result = getPrintData(undefined, { contentRef: { current: node } });
        expect(result).toBeDefined();
        expect(result!.contentNode).toBe(node);
        expect(result!.clonedContentNode).not.toBe(node);
        expect((result!.clonedContentNode as Element).querySelector("p")?.textContent).toBe("hello");
    });

    it("counts img and video nodes as resources to load", () => {
        const node = makeContent("<img src='a.png' /><img src='b.png' /><video></video>");
        const result = getPrintData(undefined, { contentRef: { current: node } });
        expect(result!.clonedImgNodes.length).toBe(2);
        expect(result!.clonedVideoNodes.length).toBe(1);
        // 2 imgs + 1 video, no global link nodes, no fonts
        expect(result!.numResourcesToLoad).toBe(3);
    });

    it("includes global stylesheet links in the resource count by default", () => {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = "https://example.com/styles.css";
        document.head.appendChild(link);

        const node = makeContent("<p>hi</p>");
        const result = getPrintData(undefined, { contentRef: { current: node } });
        expect(result!.numResourcesToLoad).toBe(1);
    });

    it("excludes global styles from the count when ignoreGlobalStyles is set", () => {
        const link = document.createElement("link");
        link.rel = "stylesheet";
        link.href = "https://example.com/styles.css";
        document.head.appendChild(link);

        const node = makeContent("<p>hi</p>");
        const result = getPrintData(undefined, {
            contentRef: { current: node },
            ignoreGlobalStyles: true,
        });
        expect(result!.numResourcesToLoad).toBe(0);
    });

    it("counts fonts as resources", () => {
        const node = makeContent("<p>hi</p>");
        const result = getPrintData(undefined, {
            contentRef: { current: node },
            fonts: [
                { family: "A", source: "url(a.woff2)" },
                { family: "B", source: "url(b.woff2)" },
            ],
        });
        expect(result!.numResourcesToLoad).toBe(2);
    });
    it("uses optional content from the callback over contentRef", () => {
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        const refNode = makeContent("<p>ref</p>");
        const optionalNode = makeContent("<p>optional</p>");
        const result = getPrintData(() => optionalNode, { contentRef: { current: refNode } });
        expect(result!.contentNode).toBe(optionalNode);
    });

    it("counts `link[as='style']` preloads but not other links", () => {
        document.head.innerHTML =
            "<link rel='preload' as='style' href='https://example.com/a.css'>" +
            "<link rel='icon' href='https://example.com/favicon.ico'>" +
            "<link rel='alternate stylesheet' href='https://example.com/alt.css'>";

        const result = getPrintData(undefined, { contentRef: { current: makeContent("<p>hi</p>") } });
        // The preload and the `rel~='stylesheet'` match; the icon does not
        expect(result!.numResourcesToLoad).toBe(2);
    });

    it("does not count global <style> tags as resources", () => {
        document.head.innerHTML = "<style>p { color: red; }</style>";
        const result = getPrintData(undefined, { contentRef: { current: makeContent("<p>hi</p>") } });
        expect(result!.numResourcesToLoad).toBe(0);
    });

    it("collects img/video nodes from the clone and canvas nodes from the original", () => {
        const node = makeContent("<img src='a.png'><video></video><canvas></canvas>");
        const result = getPrintData(undefined, { contentRef: { current: node } });
        const clone = result!.clonedContentNode as Element;
        expect(result!.clonedImgNodes[0]).toBe(clone.querySelector("img"));
        expect(result!.clonedVideoNodes[0]).toBe(clone.querySelector("video"));
        expect(result!.originalCanvasNodes[0]).toBe(node.querySelector("canvas"));
    });

    it("collects the content's root node when it is itself an <img>, <video> or <canvas>", () => {
        const img = document.createElement("img");
        img.src = "a.png";
        const imgResult = getPrintData(undefined, { contentRef: { current: img } });
        expect(imgResult!.clonedImgNodes).toEqual([imgResult!.clonedContentNode]);
        expect(imgResult!.numResourcesToLoad).toBe(1);

        const video = document.createElement("video");
        const videoResult = getPrintData(undefined, { contentRef: { current: video } });
        expect(videoResult!.clonedVideoNodes).toEqual([videoResult!.clonedContentNode]);
        expect(videoResult!.numResourcesToLoad).toBe(1);

        const canvas = document.createElement("canvas");
        const canvasResult = getPrintData(undefined, { contentRef: { current: canvas } });
        expect(canvasResult!.originalCanvasNodes).toEqual([canvas]);
    });

    it("supports a Text node as content, with no element-only resources to collect", () => {
        const text = document.createTextNode("just text");
        const result = getPrintData(() => text, {});
        expect(result).toBeDefined();
        expect(result!.contentNode).toBe(text);
        expect(result!.clonedContentNode).not.toBe(text);
        expect(result!.clonedContentNode.nodeType).toBe(Node.TEXT_NODE);
        expect(result!.clonedContentNode.textContent).toBe("just text");
        expect(result!.clonedImgNodes).toHaveLength(0);
        expect(result!.clonedVideoNodes).toHaveLength(0);
        expect(result!.originalCanvasNodes).toHaveLength(0);
        expect(result!.numResourcesToLoad).toBe(0);
    });

    it("still counts global stylesheets and fonts for Text node content", () => {
        document.head.innerHTML = "<link rel='stylesheet' href='https://example.com/a.css'>";
        const result = getPrintData(undefined, {
            contentRef: { current: document.createTextNode("ref text") },
            fonts: [{ family: "A", source: "url(a.woff2)" }],
        });
        expect(result!.numResourcesToLoad).toBe(2);
    });
});
