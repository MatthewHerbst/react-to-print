import {logMessages} from "./logMessage";
import {startPrint} from "./startPrint";
import {Font} from "../types/font";
import type {UseReactToPrintOptions} from "../types/UseReactToPrintOptions";
import { cloneShadowRoots, copyAdoptedStyleSheets } from "./clone";
import { getErrorFromUnknown } from "./getErrorMessage";
import { getVideoSourceNodes } from "./getVideoSourceNodes";
import { querySelectorAllIncludingSelf } from "./querySelectorAllIncludingSelf";

export interface HandlePrintWindowOnLoadData {
    /** The content. */
    contentNode: Node,
    /** The cloned content. This will be inserted into the print iframe */
    clonedContentNode: Node;
    /** Cloned image nodes. Used for pre-loading */
    clonedImgNodes: HTMLImageElement[];
    /** Clones video nodes. User for pre-loading */
    clonedVideoNodes: HTMLVideoElement[];
    /** Cloned video nodes whose `<source>` children have all failed to load so far */
    clonedVideoNodesWithFailedSources: Set<HTMLVideoElement>;
    /** The total number of resources to load. Printing will start once all have been loaded */
    numResourcesToLoad: number;
    /** The original canvas nodes. Used to apply paints not copied when cloning the nodes */
    originalCanvasNodes: HTMLCanvasElement[];
};

/**
 * How long to wait for a video without a `poster` to load, or fail to load, before printing
 * without it. The timers for all such videos start together, so several videos add no more waiting
 * than one. A video with a `poster` waits for the poster image instead
 */
const VIDEO_LOAD_TIMEOUT_MS = 5000;

const DEFAULT_PAGE_STYLE = `
    @page {
        /* Remove browser default header (title) and footer (url) */
        margin: 0;
    }
    @media print {
        body {
            /* Tell browsers to print background colors */
            color-adjust: exact; /* Firefox. This is an older version of "print-color-adjust" */
            print-color-adjust: exact; /* Firefox/Safari */
            -webkit-print-color-adjust: exact; /* Chrome/Safari/Edge/Opera */
        }
    }
`;

/**
 * Handles loading resources into the print window and copying over various DOM elements that
 * require special handling.
 */
export function handlePrintWindowOnLoad(
    printWindow: HTMLIFrameElement,
    data: HandlePrintWindowOnLoadData,
    options: UseReactToPrintOptions
) {
    const {
        contentNode,
        clonedContentNode,
        clonedImgNodes,
        clonedVideoNodes,
        clonedVideoNodesWithFailedSources,
        numResourcesToLoad,
        originalCanvasNodes,
    } = data;

    const {
        bodyClass,
        fonts,
        ignoreGlobalStyles,
        pageStyle,
        nonce,
        suppressErrors,
        copyShadowRoots
    } = options;

    const resourcesLoaded: (Element | Font | FontFace)[] = [];
    const resourcesErrored: (Element | Font | FontFace)[] = [];

    function markLoaded(resource: Element | Font | FontFace, errorMessages?: unknown[]) {
        // A resource can fire more than one settling event (e.g. a video can fire `stalled` and
        // then `loadeddata`). Each resource must be counted exactly once, otherwise printing would
        // start before the remaining resources have loaded. The first event to settle a resource
        // wins: later events, whether successes or errors, are ignored.
        if (resourcesLoaded.includes(resource) || resourcesErrored.includes(resource)) {
            logMessages({
                level: "debug",
                messages: ["Tried to mark a resource that has already been handled", resource],
                suppressErrors,
            });
            return;
        }

        if (!errorMessages) {
            resourcesLoaded.push(resource);
        } else {
            logMessages({
                messages: [
                    '"react-to-print" was unable to load a resource but will continue attempting to print the page',
                    ...errorMessages
                ],
                suppressErrors,
            });
            resourcesErrored.push(resource);
        }

        // We may have errors, but attempt to print anyways - maybe they are trivial and the
        // user will be ok ignoring them
        const numResourcesManaged = resourcesLoaded.length + resourcesErrored.length;

        if (numResourcesManaged === numResourcesToLoad) {
            startPrint(printWindow, options);
        }
    };

    // Some agents, such as IE11 and Enzyme (as of 2 Jun 2020) continuously call the
    // `onload` callback. This ensures that it is only called once.
    printWindow.onload = null;

    const domDoc = printWindow.contentDocument ?? printWindow.contentWindow?.document;

    if (domDoc) {
        const appendedContentNode = domDoc.body.appendChild(clonedContentNode);
        // Constructable stylesheets adopted by the host document are not part of the cloned markup.
        // They are global styles, so `ignoreGlobalStyles` skips them too.
        if (!ignoreGlobalStyles) {
            copyAdoptedStyleSheets(document, domDoc, domDoc, !!suppressErrors);
        }
        // Shadow roots' own adopted sheets are component-scoped and are copied regardless
        if (copyShadowRoots) {
            cloneShadowRoots(contentNode, appendedContentNode, !!suppressErrors);
        }

        if (fonts) {
            if (printWindow.contentDocument?.fonts && printWindow.contentWindow?.FontFace) {
                fonts.forEach((font) => {
                    const fontFace = new FontFace(
                        font.family,
                        font.source,
                        {weight: font.weight, style: font.style}
                    );
                    printWindow.contentDocument!.fonts.add(fontFace);
                    // Browsers only load a FontFace on their own once something on the page uses it, so
                    // waiting on `fontFace.loaded` alone would never settle for an unused font and
                    // printing would never start. `load()` starts loading and returns that same promise
                    fontFace.load()
                        .then(() => {
                            markLoaded(fontFace);
                        })
                        .catch((error: unknown) => {
                            markLoaded(fontFace, ['Failed loading the font:', fontFace, 'Load error:', getErrorFromUnknown(error)]);
                        });
                });
            } else {
                // Pretend we loaded the fonts to allow printing to continue
                fonts.forEach(font => {
                    markLoaded(font)
                });
                logMessages({
                    messages: ['"react-to-print" is not able to load custom fonts because the browser does not support the FontFace API but will continue attempting to print the page'],
                    suppressErrors
                });
            }
        }

        const pageStyleToUse = pageStyle ?? DEFAULT_PAGE_STYLE;
        const styleEl = domDoc.createElement("style");

        if (nonce) {
            styleEl.setAttribute("nonce", nonce);
            domDoc.head.setAttribute("nonce", nonce);
        }

        styleEl.appendChild(domDoc.createTextNode(pageStyleToUse));
        domDoc.head.appendChild(styleEl);

        if (bodyClass) {
            // Split on any whitespace and drop empty tokens: `classList.add("")` throws, which would
            // abort printing
            domDoc.body.classList.add(...bodyClass.split(/\s+/).filter(Boolean));
        }

        // Copy canvases
        const targetCanvasEls = domDoc.querySelectorAll("canvas");
        for (let i = 0; i < originalCanvasNodes.length; ++i) {
            // NOTE: must use original data here as the canvass elements in `clonedContentNode` will
            // not have had their painted images copied properly. This is specifically mentioned in
            // the [`cloneNode` docs](https://developer.mozilla.org/en-US/docs/Web/API/Node/cloneNode).
            const sourceCanvas = originalCanvasNodes[i];
            const targetCanvas = targetCanvasEls[i];

            // The conditional here is necessary; there is no guarantee that the index exists
            // Resolve this by changing to `.at` once we up browser requirements
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
            if (targetCanvas === undefined) {
                logMessages({
                    messages: ["A canvas element could not be copied for printing, has it loaded? `onBeforePrint` likely resolved too early.", sourceCanvas],
                    suppressErrors,
                });
                continue;
            }

            const targetCanvasContext = targetCanvas.getContext("2d");

            if (targetCanvasContext) {
                targetCanvasContext.drawImage(sourceCanvas, 0, 0);
            }
        }

        // Pre-load images
        for (let i = 0; i < clonedImgNodes.length; i++) {
            const imgNode = clonedImgNodes[i];
            const imgSrc = imgNode.getAttribute("src");

            if (!imgSrc) {
                markLoaded(imgNode, ['Found an <img> tag with an empty "src" attribute. This prevents pre-loading it.', imgNode]);
            } else {
                // https://stackoverflow.com/questions/10240110/how-do-you-cache-an-image-in-javascript
                const img = new Image();
                img.onload = () => {
                    markLoaded(imgNode);
                };
                // An image's `error` event carries no details (the browser reports the cause, such
                // as a 404, in its own console message), so log which image failed
                img.onerror = () => {
                    markLoaded(imgNode, ["Error loading <img>", imgNode]);
                };
                img.src = imgSrc;
            }
        }

        // Pre-load videos
        for (let i = 0; i < clonedVideoNodes.length; i++) {
            const videoNode = clonedVideoNodes[i];
            videoNode.preload = 'auto'; // Hint to the browser that it should load this resource

            const videoPoster = videoNode.getAttribute('poster')
            if (videoPoster) {
                // If the video has a poster, pre-load the poster image
                // https://stackoverflow.com/questions/10240110/how-do-you-cache-an-image-in-javascript
                const img = new Image();
                img.onload = () => {
                    markLoaded(videoNode);
                };
                // As for `<img>` above, the `error` event carries no details
                img.onerror = () => {
                    markLoaded(videoNode, ["Error loading video poster", videoPoster, "for video", videoNode]);
                }
                img.src = videoPoster;
            } else {
                const sourceNodes = getVideoSourceNodes(videoNode);
                const hasSrcAttribute = videoNode.hasAttribute("src");
                const hasSource = hasSrcAttribute
                    ? !!videoNode.getAttribute("src")
                    : sourceNodes.some((sourceNode) => sourceNode.getAttribute("src"));
                const allSourcesFailedMessages = [
                    "Error loading video, none of its `<source>` children could be loaded",
                    videoNode,
                ];

                if (videoNode.readyState >= 2) { // Check if the video has already loaded a frame
                    markLoaded(videoNode);
                } else if (!hasSource) {
                    // There are scenarios where there is no source yet, for example with lazy loading
                    markLoaded(videoNode, [
                        hasSrcAttribute
                            // The browser uses an empty `src` attribute, and ignores any `<source>` children
                            ? "Error loading video, its `src` attribute is empty"
                            : "Error loading video, it has no `src` attribute and no `<source>` child with a `src`",
                        videoNode,
                    ]);
                } else if (videoNode.error) {
                    // The clone starts loading as soon as it is created, before it is in the print
                    // iframe. If that has already failed, its `error` event has fired with no
                    // listener. Browsers are not required to try again when the clone moves into
                    // the iframe, and some do not, so waiting for an event could block printing
                    // forever
                    markLoaded(videoNode, ["Error loading video", videoNode, "Error", videoNode.error]);
                } else if (clonedVideoNodesWithFailedSources.has(videoNode)) {
                    // Every `<source>` was already tried and failed, before there was a listener
                    // here. See `getPrintData`. Browsers are not required to try the sources again
                    // when the clone moves into the print iframe, and some do not, so waiting for
                    // an event could block printing forever. In a browser that does try again, a
                    // source that failed only briefly could still load, but it is counted as failed
                    markLoaded(videoNode, allSourcesFailedMessages);
                } else {
                    // Browsers are not required to load a video at all, even with
                    // `preload="auto"` (for example to save data). A video that never starts
                    // loading fires none of the events below, so without this timeout printing
                    // would wait forever. Each handler below clears it
                    const loadTimeout = setTimeout(() => {
                        // The print was abandoned, for example replaced by a newer print, so
                        // logging this video as failed would be misleading
                        if (!printWindow.isConnected) {
                            return;
                        }
                        markLoaded(videoNode, [
                            `Loading video timed out, it had not loaded after ${VIDEO_LOAD_TIMEOUT_MS / 1000} seconds`,
                            videoNode,
                        ]);
                    }, VIDEO_LOAD_TIMEOUT_MS);
                    const settleVideo = (errorMessages?: unknown[]) => {
                        clearTimeout(loadTimeout);
                        markLoaded(videoNode, errorMessages);
                    };

                    if (sourceNodes.length > 0) {
                        // When a `<source>` fails, the browser fires `error` on that `<source>` and
                        // tries the next one. When the last one fails, nothing fires on the video
                        // itself, so without this listener printing would wait for the timeout
                        sourceNodes[sourceNodes.length - 1].addEventListener("error", () => {
                            settleVideo(allSourcesFailedMessages);
                        });
                    }

                    videoNode.onloadeddata = () => {
                        settleVideo();
                    };

                    // TODO: why do `onabort` and `onstalled` seem to fire all the time even if there is no issue?
                    // videoNode.onabort = () => markLoaded(videoNode, ["Loading video aborted", videoNode], suppressErrors);
                    // A media element's `error` event carries no error. The details are on the
                    // element's `error` property (a `MediaError`)
                    videoNode.onerror = () => {
                        settleVideo(["Error loading video", videoNode, "Error", videoNode.error]);
                    };
                    // videoNode.onemptied = () => markLoaded(videoNode, ["Loading video emptied, skipping", videoNode]);
                    videoNode.onstalled = () => {
                        settleVideo(["Loading video stalled, skipping", videoNode]);
                    }
                }
            }
        }

        // Copy select states. Without this, the first select option is printed, regardless of
        // selection state
        // Include the content's root node, which may itself be a `<select>`
        const originalSelects = querySelectorAllIncludingSelf(contentNode, "select");
        const copiedSelects = domDoc.querySelectorAll("select");
        for (let i = 0; i < originalSelects.length; i++) {
            copiedSelects[i].value = originalSelects[i].value;
        }

        if (!ignoreGlobalStyles) {
            const styleAndLinkNodes = document.querySelectorAll("style, link[rel~='stylesheet'], link[as='style']");

            for (let i = 0, styleAndLinkNodesLen = styleAndLinkNodes.length; i < styleAndLinkNodesLen; ++i) {
                const node = styleAndLinkNodes[i];

                if (node.tagName.toLowerCase() === 'style') { // <style> nodes
                    const newHeadEl = domDoc.createElement(node.tagName);
                    const sheet = (node as HTMLStyleElement).sheet;
                    if (sheet) {
                        let styleCSS = "";
                        // NOTE: for-of is not supported by IE
                        try {
                            // Accessing `sheet.cssRules` on cross-origin sheets can throw
                            // security exceptions in some browsers, notably Firefox
                            // https://github.com/MatthewHerbst/react-to-print/issues/429
                            const cssLength = sheet.cssRules.length;
                            for (let j = 0; j < cssLength; ++j) {
                                if (typeof sheet.cssRules[j].cssText === "string") {
                                    styleCSS += `${sheet.cssRules[j].cssText}\r\n`;
                                }
                            }
                        } catch (error: unknown) {
                            logMessages({
                                messages: [
                                    `A stylesheet could not be accessed. This is likely due to the stylesheet having cross-origin imports, and many browsers block script access to cross-origin stylesheets. See https://github.com/MatthewHerbst/react-to-print/issues/429 for details. You may be able to load the sheet by both marking the stylesheet with the cross \`crossorigin\` attribute, and setting the \`Access-Control-Allow-Origin\` header on the server serving the stylesheet. Alternatively, host the stylesheet on your domain to avoid this issue entirely.`, // eslint-disable-line max-len
                                    node,
                                    `Original error: ${(getErrorFromUnknown(error)).message}`,
                                ],
                                level: 'warning',
                                suppressErrors,
                            });
                        }

                        newHeadEl.setAttribute("id", `react-to-print-${i}`);
                        if (nonce) {
                            newHeadEl.setAttribute("nonce", nonce);
                        }
                        newHeadEl.appendChild(domDoc.createTextNode(styleCSS));
                        domDoc.head.appendChild(newHeadEl);
                    }
                } else { // <link> nodes, and any others
                    // Many browsers will do all sorts of weird things if they encounter an
                    // empty `href` tag (which is invalid HTML). Some will attempt to load
                    // the current page. Some will attempt to load the page"s parent
                    // directory. These problems can cause `react-to-print` to stop without
                    // any error being thrown. To avoid such problems we simply do not
                    // attempt to load these links.
                    if (node.getAttribute("href")) {
                        // Browser's don't display `disabled` `link` nodes, so we need to filter them out
                        // https://developer.mozilla.org/en-US/docs/Web/HTML/Element/link#attr-disabled
                        // https://caniuse.com/mdn-html_elements_link_disabled
                        // TODO: ideally we could just filter these out on selection using
                        // a selector such as: `link[rel='stylesheet']:not([disabled])`
                        // https://stackoverflow.com/questions/27733826/css-selectors-for-excluding-by-attribute-presence
                        // However, that doesn't seem to work. Why?
                        if (!node.hasAttribute("disabled")) {
                            const newHeadEl = domDoc.createElement(node.tagName);

                            // Manually re-create the node
                            // TODO: document why cloning the node won't work? I don't recall
                            // the reasoning behind why we do it this way
                            // NOTE: node.attributes has NamedNodeMap type that is not an Array
                            // and can be iterated only via direct [i] access
                            for (let j = 0, attrLen = node.attributes.length; j < attrLen; ++j) {
                                const attr = node.attributes[j];
                                // The conditional here is necessary; there is no guarantee that the index exists
                                // Resolve this by changing to `.at` once we up browser requirements
                                // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
                                if (attr) {
                                    newHeadEl.setAttribute(attr.nodeName, attr.nodeValue ?? "");
                                }
                            }

                            newHeadEl.onload = () => {
                                markLoaded(newHeadEl);
                            };
                            // A `<link>`'s `error` event carries no details either
                            newHeadEl.onerror = () => {
                                markLoaded(newHeadEl, ["Failed to load", newHeadEl]);
                            }
                            if (nonce) {
                                newHeadEl.setAttribute("nonce", nonce);
                            }
                            domDoc.head.appendChild(newHeadEl);
                        } else {
                            logMessages({
                                messages: ['`react-to-print` encountered a <link> tag with a `disabled` attribute and will ignore it. Note that the `disabled` attribute is deprecated, and some browsers ignore it. You should stop using it. https://developer.mozilla.org/en-US/docs/Web/HTML/Element/link#attr-disabled. The <link> is:', node],
                                level: 'warning',
                                suppressErrors,
                            });
                            // `true` because this isn't an error: we are intentionally skipping this node
                            markLoaded(node);
                        }
                    } else {
                        logMessages({
                            messages: ['`react-to-print` encountered a <link> tag with an empty `href` attribute. In addition to being invalid HTML, this can cause problems in many browsers, and so the <link> was not loaded. The <link> is:', node],
                            level: 'warning',
                            suppressErrors,
                        });
                        // `true` because we"ve already shown a warning for this
                        markLoaded(node);
                    }
                }
            }
        }
    }

    // Handle the base case where there are no resources to load
    if (numResourcesToLoad === 0) {
        startPrint(printWindow, options);
    }
}
