import * as React from 'react';

import { ComponentToPrint } from "../ComponentToPrint";
import { useReactToPrint } from "../../src/hooks/useReactToPrint";

/**
 * Shows how errors thrown by `onBeforePrint` or a custom `print` function are routed to
 * `onPrintError`, so the app can react to them (here, by displaying them).
 */
export const OnPrintError = () => {
  const componentRef = React.useRef<HTMLDivElement>(null);
  const [lastError, setLastError] = React.useState<string | null>(null);

  const handlePrintError = React.useCallback((errorLocation: "onBeforePrint" | "print", error: Error) => {
    console.log("`onPrintError` called", errorLocation, error); // tslint:disable-line no-console
    setLastError(`${errorLocation}: ${error.message}`);
  }, []);

  const printWithFailingOnBeforePrint = useReactToPrint({
    contentRef: componentRef,
    onBeforePrint: () => Promise.reject(new Error("Data for the printout failed to load")),
    onPrintError: handlePrintError,
  });

  const printWithFailingPrint = useReactToPrint({
    contentRef: componentRef,
    onPrintError: handlePrintError,
    print: () => Promise.reject(new Error("The custom print service is unavailable")),
  });

  return (
    <div>
      <button onClick={() => { setLastError(null); printWithFailingOnBeforePrint(); }}>
        Print (failing onBeforePrint)
      </button>
      <button onClick={() => { setLastError(null); printWithFailingPrint(); }}>
        Print (failing custom print)
      </button>
      {lastError && <p className="indicator" role="alert">{lastError}</p>}
      <ComponentToPrint ref={componentRef} />
    </div>
  );
};
