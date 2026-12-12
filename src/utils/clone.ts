import {logMessages} from "./logMessage";
import {getErrorFromUnknown} from "./getErrorMessage";

/**
 * Serializes the rules of a stylesheet. `@import` rules are inlined because `replaceSync` silently
 * drops them. Imported sheets that cannot be read (for example cross-origin) are reported via
 * `onSkippedImport` and skipped.
 */
function serializeRules(
    rules: CSSRuleList,
    onSkippedImport: (rule: CSSImportRule, error: unknown) => void,
): string {
    let cssText = "";
    for (let i = 0; i < rules.length; i++) {
        const rule = rules[i];
        if (rule instanceof CSSImportRule) {
            try {
                const imported = serializeRules(rule.styleSheet!.cssRules, onSkippedImport);
                const media = rule.media.mediaText;
                cssText += media ? `@media ${media} {\r\n${imported}}\r\n` : imported;
            } catch (error: unknown) {
                onSkippedImport(rule, error);
            }
        } else {
            cssText += `${rule.cssText}\r\n`;
        }
    }
    return cssText;
}

/**
 * Copies constructable stylesheets (`adoptedStyleSheets`) from a source document or shadow root to a
 * target document or shadow root. These sheets are not represented in `innerHTML`, so without this
 * any styles applied via `adoptedStyleSheets` - common with web component frameworks such as Lit -
 * would be missing from the print output. See #770.
 *
 * The source sheets belong to the main document and cannot be adopted directly by the print
 * iframe's document (browsers throw "Sharing constructed stylesheets in multiple documents is not
 * allowed"). We therefore reconstruct each sheet in the target document from its serialized rules,
 * preserving its media and disabled state. Note that a sheet's `baseURL` cannot be read, so relative
 * `url(...)` references resolve against the print document instead.
 */
export function copyAdoptedStyleSheets(
    sourceRoot: DocumentOrShadowRoot,
    targetRoot: DocumentOrShadowRoot,
    targetDoc: Document,
    suppressErrors: boolean,
): void {
    // `adoptedStyleSheets` is not supported in all browsers, hence the guard
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (!sourceRoot.adoptedStyleSheets || sourceRoot.adoptedStyleSheets.length === 0) {
        return;
    }

    // Some browsers that expose `adoptedStyleSheets` may still not support constructing a
    // `CSSStyleSheet` directly. Guard against that so we degrade gracefully rather than throw.
    const targetWindow = targetDoc.defaultView;
    if (!targetWindow?.CSSStyleSheet) {
        return;
    }

    const reconstructedSheets: CSSStyleSheet[] = [];

    for (const sourceSheet of sourceRoot.adoptedStyleSheets) {
        try {
            const cssText = serializeRules(sourceSheet.cssRules, (rule, error) => {
                logMessages({
                    messages: [
                        "`react-to-print` was unable to inline an `@import` in a constructable stylesheet and will skip it.",
                        rule,
                        `Original error: ${getErrorFromUnknown(error).message}`,
                    ],
                    level: "warning",
                    suppressErrors,
                });
            });

            const newSheet = new targetWindow.CSSStyleSheet({media: sourceSheet.media.mediaText});
            newSheet.replaceSync(cssText);
            newSheet.disabled = sourceSheet.disabled;
            reconstructedSheets.push(newSheet);
        } catch (error: unknown) {
            logMessages({
                messages: [
                    "`react-to-print` was unable to copy a constructable stylesheet and will skip it.",
                    sourceSheet,
                    `Original error: ${getErrorFromUnknown(error).message}`,
                ],
                level: "warning",
                suppressErrors,
            });
        }
    }

    targetRoot.adoptedStyleSheets = reconstructedSheets;
}

function collectElements(root: HTMLElement): HTMLElement[] {
    const elements: HTMLElement[] = [];
    const walker: TreeWalker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, null);

    let element: Node | null = walker.nextNode();
    while (element) {
        elements.push(element as HTMLElement);
        element = walker.nextNode();
    }

    return elements;
}

export function cloneShadowRoots(sourceNode: Node, targetNode: Node, suppressErrors: boolean): void {

    const sourceElements = collectElements(sourceNode as HTMLElement);
    const targetElements = collectElements(targetNode as HTMLElement);

    if (sourceElements.length !== targetElements.length) {
        logMessages({
            messages: ["When cloning shadow root content, source and target elements have different size, so shadow roots and their adopted stylesheets will not be copied. `onBeforePrint` likely resolved too early.", sourceNode, targetNode],
            suppressErrors,
        });
        return;
    }

    for (let i = 0; i < sourceElements.length; i++) {
        const sourceElement = sourceElements[i];
        const targetElement = targetElements[i];

        const shadowRoot = sourceElement.shadowRoot;
        if (shadowRoot !== null) {
            const copiedShadowRoot = targetElement.attachShadow({mode: shadowRoot.mode});

            copiedShadowRoot.innerHTML = shadowRoot.innerHTML;

            copyAdoptedStyleSheets(shadowRoot, copiedShadowRoot, copiedShadowRoot.ownerDocument, suppressErrors);

            // Recursively clone any nested Shadow DOMs within this Shadow DOM content
            cloneShadowRoots(shadowRoot, copiedShadowRoot, suppressErrors);
        }
    }
}
