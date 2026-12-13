import * as React from 'react';

import { ComponentToPrint } from "../ComponentToPrint";
import { CUSTOM_FONTS } from "../fonts";
import { useReactToPrint } from "../../src/hooks/useReactToPrint";

/**
 * Demonstrates the options that customize the print iframe itself: extra `<body>` classes, a custom
 * `@page` style, the iframe's dimensions, the delay before printing, and keeping the iframe mounted
 * after printing so it can be inspected in the developer tools.
 */
export const CustomOptions = () => {
  const componentRef = React.useRef<HTMLDivElement>(null);

  const handleAfterPrint = React.useCallback(() => {
    console.log("`onAfterPrint` called"); // tslint:disable-line no-console
  }, []);

  const printFn = useReactToPrint({
    bodyClass: "print-body custom-options",
    contentRef: componentRef,
    documentTitle: "CustomOptionsFileName",
    fonts: CUSTOM_FONTS,
    onAfterPrint: handleAfterPrint,
    pageStyle: "@page { size: A4 portrait; margin: 12mm; }",
    preserveAfterPrint: true,
    printDelay: 1000,
    printIframeProps: {
      height: 600,
      width: 800,
    },
  });

  return (
    <div>
      <h3>
        Prints after a 1 second delay from an 800x600 iframe that is kept in the DOM after printing
        (look for <code>#printWindow</code> in the developer tools)
      </h3>
      <button onClick={printFn}>Print</button>
      <ComponentToPrint ref={componentRef} />
    </div>
  );
};
