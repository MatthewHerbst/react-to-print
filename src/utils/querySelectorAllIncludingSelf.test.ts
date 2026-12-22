import { describe, expect, it } from "vitest";

import { querySelectorAllIncludingSelf } from "./querySelectorAllIncludingSelf";

describe("querySelectorAllIncludingSelf", () => {
    it("returns matching descendants when the node itself does not match", () => {
        const node = document.createElement("div");
        node.innerHTML = "<img id='a'><p><img id='b'></p>";

        expect(querySelectorAllIncludingSelf(node, "img").map((img) => img.id)).toEqual(["a", "b"]);
    });

    it("includes the node itself, first, when it matches", () => {
        const node = document.createElement("select");
        node.id = "root";

        expect(querySelectorAllIncludingSelf(node, "select")).toEqual([node]);
    });

    it("puts the matching node before its matching descendants, in document order", () => {
        // A <canvas> may contain fallback content, including another canvas
        const node = document.createElement("canvas");
        node.id = "root";
        node.innerHTML = "<canvas id='inner'></canvas>";

        expect(querySelectorAllIncludingSelf(node, "canvas").map((canvas) => canvas.id)).toEqual(["root", "inner"]);
    });

    it("returns an empty list for a Text node", () => {
        expect(querySelectorAllIncludingSelf(document.createTextNode("text"), "img")).toEqual([]);
    });
});
