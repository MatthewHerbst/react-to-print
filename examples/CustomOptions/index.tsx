import * as React from 'react';

import { ComponentToPrint } from "../ComponentToPrint";
import { CUSTOM_FONTS } from "../fonts";
import { useReactToPrint } from "../../src/hooks/useReactToPrint";

/**
 * Demonstrates the options that customize the print iframe itself: extra `<body>` classes (which
 * print-only CSS can target, here `.print-body .relativeCSS` dashes the border), a custom page style,
 * the iframe's dimensions and attributes, the delay before printing, and keeping the iframe mounted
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
    // A custom pageStyle replaces the default one, so keep its background-color printing rules
    pageStyle: "@page { margin: 12mm; } @media print { body { print-color-adjust: exact; -webkit-print-color-adjust: exact; } }",
    preserveAfterPrint: true,
    printDelay: 1000,
    printIframeProps: {
      allow: "fullscreen",
      height: 600,
      referrerPolicy: "no-referrer",
      width: 800,
    },
  });

  return (
    <div>
      <h3>
        Prints with 12mm margins and a dashed border after a 1 second delay, from an 800x600 iframe
        that is kept in the DOM after printing (look for <code>#printWindow</code> in the developer
        tools)
      </h3>
      <button onClick={printFn}>Print</button>
      <ComponentToPrint ref={componentRef} />
    </div>
  );
};
