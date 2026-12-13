import * as React from 'react';

import { ComponentToPrint } from "../ComponentToPrint";
import { useReactToPrint } from "../../src/hooks/useReactToPrint";

/**
 * Print without copying the page's global `<style>` and `<link>` stylesheets. Only styles that live
 * inside the printed content itself (plus `pageStyle`) apply.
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
      <h3>The printout will not include the page&apos;s global styles</h3>
      <button onClick={printFn}>Print</button>
      <ComponentToPrint ref={componentRef} />
    </div>
  );
};
