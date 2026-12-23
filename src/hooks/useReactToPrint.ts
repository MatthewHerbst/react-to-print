import { useCallback } from "react";

import type { UseReactToPrintOptions } from "../types/UseReactToPrintOptions";
import { generatePrintWindow } from "../utils/generatePrintWindow";
import { logMessages } from "../utils/logMessage";
import { UseReactToPrintHookContent } from "../types/UseReactToPrintHookContent";
import { removePreviousPrintIframe } from "../utils/removePrintIframe";
import { UseReactToPrintFn } from "../types/UseReactToPrintFn";
import { appendPrintWindow } from "../utils/appendPrintWindow";
import { getErrorFromUnknown } from "../utils/getErrorMessage";
import { getPrintData } from "../utils/getPrintData";

/**
 * Counts print requests across every `useReactToPrint` instance, since they share one print
 * iframe. Only the latest request goes on to print.
 */
let latestPrintRequest = 0;

export function useReactToPrint({
    bodyClass,
    contentRef,
    copyShadowRoots,
    documentTitle,
    fonts,
    ignoreGlobalStyles,
    nonce,
    onAfterPrint,
    onBeforePrint,
    onPrintError,
    pageStyle,
    preserveAfterPrint,
    print,
    printDelay,
    printIframeProps,
    suppressErrors,
}: UseReactToPrintOptions): UseReactToPrintFn {
    const handlePrint = useCallback((optionalContent?: UseReactToPrintHookContent) => {
        const printRequest = ++latestPrintRequest;

        // A new print replaces any earlier print still in progress, or kept by `preserveAfterPrint`
        removePreviousPrintIframe();

        function beginPrint() {
            // A newer print was requested, by any hook, while waiting for this request's
            // `onBeforePrint`. Only requests with an `onBeforePrint` can get here: without one,
            // `beginPrint` runs synchronously, before anything else can request a print. The newer
            // request replaces this one, so only one print happens.
            if (printRequest !== latestPrintRequest) {
                logMessages({
                    level: "warning",
                    messages: ["Printing was skipped because a newer print was requested (by this or another `useReactToPrint` hook) while waiting for this request's `onBeforePrint` to resolve. Only the latest request prints, so `onAfterPrint` will not be called for this one."],
                    suppressErrors,
                });
                return;
            }

            const options: UseReactToPrintOptions = {
                bodyClass,
                contentRef,
                copyShadowRoots,
                documentTitle,
                fonts,
                ignoreGlobalStyles,
                nonce,
                onAfterPrint,
                onBeforePrint,
                onPrintError,
                pageStyle,
                preserveAfterPrint,
                print,
                printDelay,
                printIframeProps,
                suppressErrors,
            };
            
            const printWindow = generatePrintWindow(printIframeProps);
            const data = getPrintData(optionalContent, options);

            if (!data) {
                logMessages({
                    messages: ['There is nothing to print'],
                    suppressErrors,
                });
                return;
            }

            appendPrintWindow(printWindow, data, options);
        }

        // Ensure we run `onBeforePrint` before appending the print window, which kicks off loading
        // needed resources once mounted
        // TODO: At this point we should remove `onBeforePrint` completely and just have consumers
        // call the print function when they are ready. 
        if (onBeforePrint) {
            // `onBeforePrint`'s own rejection is handled in `then`'s second argument, and an error
            // thrown by `beginPrint` (for example by the optional-content callback) in the first,
            // so each is logged with an accurate message. The final `.catch` is for an error thrown
            // synchronously by `onPrintError` itself while handling either, which would otherwise
            // become an unhandled rejection.
            onBeforePrint()
                .then(
                    () => {
                        try {
                            beginPrint();
                        } catch (error: unknown) {
                            if (onPrintError) {
                                // `onPrintError` has no location for this, and adding one would
                                // be a breaking type change, so it keeps receiving these errors
                                // as `onBeforePrint` errors, as it always has
                                onPrintError("onBeforePrint", getErrorFromUnknown(error));
                            } else {
                                // Log the error as-is: `getErrorFromUnknown` would replace a
                                // non-Error value with "Unknown Error"
                                logMessages({
                                    messages: ["An error was thrown while preparing the content to print, after `onBeforePrint` resolved:", error],
                                    suppressErrors,
                                });
                            }
                        }
                    },
                    (error: unknown) => {
                        if (onPrintError) {
                            onPrintError("onBeforePrint", getErrorFromUnknown(error));
                        } else {
                            // Log the rejection as-is: `getErrorFromUnknown` would replace a
                            // non-Error value with "Unknown Error"
                            logMessages({
                                messages: ["An error was thrown by the specified `onBeforePrint` function:", error],
                                suppressErrors,
                            });
                        }
                    },
                )
                .catch((error: unknown) => {
                    logMessages({
                        messages: ["An error was thrown by the specified `onPrintError` function:", error],
                        suppressErrors,
                    });
                });
        } else {
            beginPrint();
        }
    }, [
        bodyClass,
        contentRef,
        copyShadowRoots,
        documentTitle,
        fonts,
        ignoreGlobalStyles,
        nonce,
        onAfterPrint,
        onBeforePrint,
        onPrintError,
        pageStyle,
        preserveAfterPrint,
        printDelay,
        printIframeProps,
        print,
        suppressErrors,
    ]);

    return handlePrint;
}
