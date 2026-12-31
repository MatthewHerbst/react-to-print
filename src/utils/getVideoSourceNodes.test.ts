import { describe, expect, it } from "vitest";

import { getVideoSourceNodes } from "./getVideoSourceNodes";

function makeVideo(html: string): HTMLVideoElement {
    const template = document.createElement("template");
    template.innerHTML = html;
    return template.content.firstElementChild as HTMLVideoElement;
}

describe("getVideoSourceNodes", () => {
    it("returns the direct <source> children, in order", () => {
        const video = makeVideo("<video><source src='a.webm'><track><source src='b.mp4'><div><source src='c.mp4'></div></video>");

        expect(getVideoSourceNodes(video).map((node) => node.getAttribute("src"))).toEqual(["a.webm", "b.mp4"]);
    });

    it.each([
        ["a src", "<video src='v.mp4'><source src='a.webm'></video>"],
        ["an empty src", "<video src=''><source src='a.webm'></video>"],
    ])("returns nothing for a video with %s, which ignores its <source> children", (_label, html) => {
        expect(getVideoSourceNodes(makeVideo(html))).toEqual([]);
    });

    it("returns nothing for a video without <source> children", () => {
        expect(getVideoSourceNodes(makeVideo("<video></video>"))).toEqual([]);
    });
});
