/**
 * Returns the `<source>` children a video loads from, which the browser tries in order. A video
 * with a `src` attribute loads from that instead, and ignores its `<source>` children.
 */
export function getVideoSourceNodes(videoNode: HTMLVideoElement): Element[] {
    if (videoNode.hasAttribute("src")) {
        return [];
    }
    return Array.from(videoNode.children).filter((child) => child.tagName.toLowerCase() === "source");
}
