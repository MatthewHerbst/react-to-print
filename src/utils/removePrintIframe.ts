import { DEFAULT_PRINT_WINDOW_ID } from "../consts";
import type { UseReactToPrintOptions } from "../types/UseReactToPrintOptions";

/** Print iframes removed because a newer print replaced them */
const replacedPrintWindows = new WeakSet<Element>();

/**
 * Removes the print iframe left by an earlier print (one still in progress, or one kept by
 * `preserveAfterPrint`), since a new print replaces it.
 */
export function removePreviousPrintIframe() {
    const previousPrintWindow = document.getElementById(DEFAULT_PRINT_WINDOW_ID);

    if (previousPrintWindow) {
        replacedPrintWindows.add(previousPrintWindow);
        previousPrintWindow.remove();
    }
}

/**
 * Removes a print's own iframe once it has finished, unless `preserveAfterPrint` is set. Only ever
 * removes the given iframe: by the time an earlier print finishes, the iframe in the document may
 * belong to a newer print.
 */
export function removePrintIframe(
    printWindow: HTMLIFrameElement,
    preserveAfterPrint: UseReactToPrintOptions["preserveAfterPrint"],
) {
    if (!preserveAfterPrint) {
        printWindow.remove();
    }
}

/** Whether a print iframe was removed because a newer print replaced it */
export function wasReplacedByNewerPrint(printWindow: HTMLIFrameElement) {
    return replacedPrintWindows.has(printWindow);
}
