import { useCallback } from "react";

import type { UseReactToPrintOptions } from "../types/UseReactToPrintOptions";
import { generatePrintWindow } from "../utils/generatePrintWindow";
import { logMessages } from "../utils/logMessage";
import { UseReactToPrintHookContent } from "../types/UseReactToPrintHookContent";
import { removePreviousPrintIframe } from "../utils/removePrintIframe";
import { UseReactToPrintFn } from "../types/UseReactToPrintFn";
import { appendPrintWindow } from "../utils/appendPrintWindow";
import { callOnPrintError } from "../utils/callOnPrintError";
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
            /**
             * Passes an error to `onPrintError` as an `onBeforePrint` error, or logs it with
             * `message` when there is no `onPrintError`. An error thrown, or a promise rejected, by
             * `onPrintError` itself is logged.
             */
            function reportError(error: unknown, message: string) {
                if (onPrintError) {
                    callOnPrintError(onPrintError, "onBeforePrint", getErrorFromUnknown(error), suppressErrors);
                } else {
                    // Log the error as-is: `getErrorFromUnknown` would replace a non-Error value
                    // with "Unknown Error"
                    logMessages({ messages: [message, error], suppressErrors });
                }
            }

            // `onBeforePrint`'s own rejection is handled in `then`'s second argument, and an error
            // thrown by `beginPrint` (for example by the optional-content callback) in the first,
            // so each is logged with an accurate message. `onPrintError` has no location for a
            // `beginPrint` error, and adding one would be a breaking type change, so it keeps
            // receiving those as `onBeforePrint` errors, as it always has. The final `.catch` is a
            // safety net, so nothing unexpected becomes an unhandled rejection.
            // `onBeforePrint` is called inside a promise so that an error it throws synchronously,
            // instead of returning a rejected promise, is handled as a rejection too, rather than
            // reaching the caller
            new Promise<void>((resolve) => { resolve(onBeforePrint()); })
                .then(
                    () => {
                        try {
                            beginPrint();
                        } catch (error: unknown) {
                            // TODO (next major version): give `onPrintError` its own location for
                            // these errors (for example `"content"`), since neither
                            // `"onBeforePrint"` nor `"print"` (the custom `print` function
                            // rejected) describes them. Export the location type, and report the
                            // path without `onBeforePrint`, which currently throws to the caller,
                            // the same way. Adding a location is a breaking type change.
                            reportError(error, "An error was thrown while preparing the content to print, after `onBeforePrint` resolved:");
                        }
                    },
                    (error: unknown) => {
                        reportError(error, "An error was thrown by the specified `onBeforePrint` function:");
                    },
                )
                .catch((error: unknown) => {
                    logMessages({
                        messages: ["An unexpected error occurred while printing. This is possibly an error with `react-to-print`. Please file an issue: https://github.com/MatthewHerbst/react-to-print/issues/", error],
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
