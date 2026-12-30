import type { UseReactToPrintHookContent } from "../types/UseReactToPrintHookContent";
import type { UseReactToPrintOptions } from "../types/UseReactToPrintOptions";
import { getContentNode } from "./getContentNode";
import { getVideoSourceNodes } from "./getVideoSourceNodes";
import type { HandlePrintWindowOnLoadData } from "./handlePrintWindowOnLoad";
import { querySelectorAllIncludingSelf } from "./querySelectorAllIncludingSelf";

/** Returns `undefined` if there is nothing to print */
export function getPrintData(
    optionalContent: UseReactToPrintHookContent | undefined,
    options: UseReactToPrintOptions,
): HandlePrintWindowOnLoadData | undefined {
    const {
        contentRef,
        fonts,
        ignoreGlobalStyles,
        suppressErrors,
    } = options;

    const contentNode = getContentNode({
        contentRef,
        optionalContent,
        suppressErrors,
    });

    if (!contentNode) {
        return;
    }

    // NOTE: `canvas` elements do not have their painted images copied
    // https://developer.mozilla.org/en-US/docs/Web/API/Node/cloneNode
    const clonedContentNode = contentNode.cloneNode(true);

    const globalLinkNodes = document.querySelectorAll("link[rel~='stylesheet'], link[as='style']");
    // Include the content's root node, which may itself be an `<img>` or `<video>`
    const clonedImgNodes = querySelectorAllIncludingSelf(clonedContentNode, "img");
    const clonedVideoNodes = querySelectorAllIncludingSelf(clonedContentNode, "video");

    // A clone starts trying its `<source>` children before the print iframe has loaded, which is
    // when the listeners that wait for it are attached. When the last `<source>` fails, the browser
    // fires `error` on that `<source>` and nothing on the video, so that event must be listened for
    // now, in the same task as the cloning, or a video that fails quickly would never be counted.
    // The video's own state can't tell us instead: during loading, Chromium can report
    // `NETWORK_NO_SOURCE` and a failed `currentSrc` while it is still trying the next `<source>`
    const clonedVideoNodesWithFailedSources = new Set<HTMLVideoElement>();
    clonedVideoNodes.forEach((videoNode) => {
        const sourceNodes = getVideoSourceNodes(videoNode);
        if (sourceNodes.length > 0) {
            sourceNodes[sourceNodes.length - 1].addEventListener("error", () => {
                clonedVideoNodesWithFailedSources.add(videoNode);
            });
        }
    });

    const numFonts = fonts ? fonts.length : 0;

    const numResourcesToLoad =
        (ignoreGlobalStyles ? 0 : globalLinkNodes.length) +
        clonedImgNodes.length +
        clonedVideoNodes.length +
        numFonts;

    return {
        contentNode,
        clonedContentNode,
        clonedImgNodes,
        clonedVideoNodes,
        clonedVideoNodesWithFailedSources,
        numResourcesToLoad,
        originalCanvasNodes: querySelectorAllIncludingSelf(contentNode, "canvas"),
    };
}