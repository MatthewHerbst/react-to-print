import { logMessages } from "./logMessage";
import { removePrintIframe, wasReplacedByNewerPrint } from "./removePrintIframe";
import type { UseReactToPrintOptions } from "../types/UseReactToPrintOptions";
import { callOnPrintError } from "./callOnPrintError";
import { getErrorFromUnknown } from "./getErrorMessage";

/** How long mobile browsers are given to open the print dialog after `print()` returns */
const MOBILE_PRINT_DIALOG_DELAY_MS = 500;

/**
 * Starts the main printing process. This includes determining if we are running the default
 * printing process or using a custom `print` function, handling updating the print windows's title
 * if a `documentTitle` is set, calling `onAfterPrint`, and removing the print iframe based on the
 * value of `preserveAfterPrint`.
 */
export function startPrint(printWindow: HTMLIFrameElement, options: UseReactToPrintOptions) {
    const {
        documentTitle,
        onAfterPrint,
        onPrintError,
        preserveAfterPrint,
        print,
        printDelay,
        suppressErrors,
    } = options;

    // Some browsers such as Safari don't always behave well without this timeout
    setTimeout(() => {
        if (!printWindow.isConnected) {
            if (wasReplacedByNewerPrint(printWindow)) {
                // Expected when printing is triggered again quickly, so only a debug message, to
                // help explain why a print never happened
                logMessages({
                    level: "debug",
                    messages: ["Printing was cancelled because a newer print started before this one was ready to print. Only the newer print will be printed."],
                    suppressErrors,
                });
            } else {
                // Something outside the library removed the print iframe
                logMessages({
                    messages: ["Printing was cancelled because the print iframe was removed from the document before printing started."],
                    suppressErrors,
                });
            }
            return;
        }

        if (printWindow.contentWindow) {
            printWindow.contentWindow.focus(); // Needed for IE 11

            function handleAfterPrint() {
                // Run `onAfterPrint` inside a promise, so a synchronous throw and the rejection of
                // a returned promise (`onAfterPrint` is typed `() => void`, but an async function
                // is assignable to that type) are both handled by the one `.catch`. Printing
                // itself succeeded, so neither may reach the custom `print` path's `.catch` below,
                // and `onPrintError` has no `onAfterPrint` location, so log it. Cleanup below does
                // not wait for the promise.
                new Promise<void>((resolve) => {
                    resolve(onAfterPrint?.());
                }).catch((error: unknown) => {
                    // Log the error as-is: `getErrorFromUnknown` would replace a non-Error value
                    // with "Unknown Error"
                    logMessages({
                        messages: ["An error was thrown by the specified `onAfterPrint` function:", error],
                        suppressErrors,
                    });
                });

                // Clean up even if `onAfterPrint` threw
                removePrintIframe(printWindow, preserveAfterPrint);
            }

            if (print) {
                // Run `print` inside a promise so a synchronous throw is handled like a rejection,
                // instead of escaping this timer callback uncaught
                new Promise<void>((resolve) => {
                    resolve(print(printWindow));
                })
                    .then(handleAfterPrint)
                    .catch((error: unknown) => {
                        // A failed print is still finished, so clean up as after a successful one
                        removePrintIframe(printWindow, preserveAfterPrint);

                        if (onPrintError) {
                            callOnPrintError(onPrintError, "print", getErrorFromUnknown(error), suppressErrors);
                        } else {
                            logMessages({
                                // Log the rejection as-is: `getErrorFromUnknown` would replace a
                                // non-Error value with "Unknown Error"
                                messages: ["An error was thrown by the specified `print` function:", error],
                                suppressErrors,
                            });
                        }
                    });
            } else {
                let restoreTitles: (() => void) | undefined;

                // Some browsers do not have a `.print` available, even though they should
                // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
                if (printWindow.contentWindow.print) {
                    const tempContentDocumentTitle = printWindow.contentDocument?.title ?? '';
                    const tempOwnerDocumentTitle = printWindow.ownerDocument.title;

                    const resolvedTitle = typeof documentTitle === 'function' 
                        ? documentTitle() 
                        : documentTitle;

                    // Override page and various target content titles during print
                    // NOTE: some browsers seem to take the print title from the highest level
                    // title, while others take it from the lowest level title. So, we set the title
                    // in a few places and hope the current browser takes one of them :pray:
                    if (resolvedTitle) {
                        // Print filename in Chrome
                        printWindow.ownerDocument.title = resolvedTitle;

                        // Print filename in Firefox, Safari
                        if (printWindow.contentDocument) {
                            printWindow.contentDocument.title = resolvedTitle;
                        }

                        restoreTitles = () => {
                            printWindow.ownerDocument.title = tempOwnerDocumentTitle;

                            if (printWindow.contentDocument) {
                                printWindow.contentDocument.title = tempContentDocumentTitle;
                            }
                        };
                    }

                    printWindow.contentWindow.print();
                } else {
                    // Some browsers, such as Firefox Android, do not support printing at all
                    // https://developer.mozilla.org/en-US/docs/Web/API/Window/print
                    logMessages({
                        messages: ["Printing for this browser is not currently possible: the browser does not have a `print` method available for iframes."],
                        suppressErrors,
                    });
                }

                // Restore the page's original titles, then run `onAfterPrint`, so it sees the
                // page as it was before printing
                function finishPrint() {
                    restoreTitles?.();
                    handleAfterPrint();
                }

                /**
                 * On mobile browsers `print()` returns before the print dialog opens, and the dialog
                 * reads the document title asynchronously. Finishing immediately would call
                 * `onAfterPrint` before the dialog opens (#187), and restore the title before the
                 * dialog reads it, so `documentTitle` would be ignored (#791). Wait for the dialog.
                 *
                 * @see [Stack Overflow Reference](https://stackoverflow.com/q/77215077/4899926)
                 */
                if (isMobileBrowser()) {
                    setTimeout(finishPrint, MOBILE_PRINT_DIALOG_DELAY_MS);
                } else {
                    finishPrint();
                }
            }
        } else {
            logMessages({
                messages: ["Printing failed because the `contentWindow` of the print iframe did not load. This is possibly an error with `react-to-print`. Please file an issue: https://github.com/MatthewHerbst/react-to-print/issues/"],
                suppressErrors,
            });
        }
    }, printDelay ?? 500);
}

/**
 * Determines if the current browser is a mobile browser by checking the `navigator.userAgent` 
 * against a predefined list of common mobile browser identifiers.
 * 
 * Note: This function is not exhaustive and may not detect all mobile browsers, 
 * as it is designed to remain simple and lightweight.
 * 
 * @see [Stack Overflow Reference](https://stackoverflow.com/a/11381730/4899926)
 */
function isMobileBrowser() {
    const toMatch = [
        /Android/i,
        /webOS/i,
        /iPhone/i,
        /iPad/i,
        /iPod/i,
        /BlackBerry/i,
        /Windows Phone/i
    ];

    return toMatch.some(toMatchItem => {
        return (
            // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
            navigator.userAgent ??

            // Retained for compatibility with browsers that use `navigator.vendor` to identify the browser.
            // eslint-disable-next-line @typescript-eslint/no-deprecated
            navigator.vendor ??

            // Retained for compatibility with older versions of Opera that use `window.opera`.
            ('opera' in window && window.opera)
        ).match(toMatchItem)
    })
}
