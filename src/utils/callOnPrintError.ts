import type { UseReactToPrintOptions } from "../types/UseReactToPrintOptions";
import { logMessages } from "./logMessage";

type OnPrintErrorLocation = Parameters<NonNullable<UseReactToPrintOptions["onPrintError"]>>[0];

/**
 * Calls `onPrintError` inside a promise, so an error it throws and the rejection of a promise it
 * returns (`onPrintError` is typed to return `void`, but an async function is assignable to that
 * type) are both logged, instead of escaping uncaught or becoming an unhandled rejection. Nothing
 * waits for the promise, so the rest of printing carries on as before.
 */
export function callOnPrintError(
    // `unknown`, not `void`: `onPrintError` may return a promise
    onPrintError: (errorLocation: OnPrintErrorLocation, error: Error) => unknown,
    errorLocation: OnPrintErrorLocation,
    error: Error,
    suppressErrors: boolean | undefined,
) {
    new Promise<unknown>((resolve) => {
        resolve(onPrintError(errorLocation, error));
    }).catch((onPrintErrorError: unknown) => {
        logMessages({
            messages: ["An error was thrown by the specified `onPrintError` function:", onPrintErrorError],
            suppressErrors,
        });
    });
}
