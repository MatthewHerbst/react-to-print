import * as React from 'react';

import { ComponentToPrint } from "../ComponentToPrint";
import { useReactToPrint } from "../../src/hooks/useReactToPrint";

/**
 * Print without copying the page's global `<style>` and `<link>` stylesheets into the print iframe.
 */
export const IgnoreGlobalStyles = () => {
  const componentRef = React.useRef<HTMLDivElement>(null);

  const printFn = useReactToPrint({
    contentRef: componentRef,
    documentTitle: "UnstyledFileName",
    ignoreGlobalStyles: true,
  });

  return (
    <div>
      <h3>The printout will not include the page&apos;s global &lt;style&gt; and &lt;link&gt; stylesheets</h3>
      <button onClick={printFn}>Print</button>
      <ComponentToPrint ref={componentRef} />
    </div>
  );
};
