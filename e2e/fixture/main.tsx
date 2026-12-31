import React, { StrictMode, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

// Import directly from source so the e2e tests exercise the real library code
import { useReactToPrint } from "../../src";

// A document-level constructable stylesheet, which must be copied into the print iframe
const documentSheet = new CSSStyleSheet();
documentSheet.replaceSync(".adopted-document { color: rgb(40, 50, 60); }");
document.adoptedStyleSheets = [...document.adoptedStyleSheets, documentSheet];

/** A shadow host whose styles come only from an adopted stylesheet, as Lit-style components do */
function ShadowWidget() {
    const hostRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const host = hostRef.current;
        // StrictMode runs effects twice; a host can only have one shadow root
        if (!host || host.shadowRoot) {
            return;
        }

        const shadowRoot = host.attachShadow({ mode: "open" });
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(".shadow-content { color: rgb(70, 80, 90); }");
        shadowRoot.adoptedStyleSheets = [sheet];
        shadowRoot.innerHTML = '<span class="shadow-content">Shadow content</span>';
    }, []);

    return <div id="shadow-host" ref={hostRef} />;
}

/** A canvas painted solid rgb(200, 0, 0), which is the content's root node when printed */
function PaintedCanvas({ canvasRef }: { canvasRef: React.RefObject<HTMLCanvasElement | null> }) {
    useEffect(() => {
        const context = canvasRef.current?.getContext("2d");
        if (context) {
            context.fillStyle = "rgb(200, 0, 0)";
            context.fillRect(0, 0, 200, 100);
        }
    }, [canvasRef]);

    return <canvas id="root-canvas" ref={canvasRef} width={200} height={100} />;
}

function App() {
    const contentRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const selectRef = useRef<HTMLSelectElement>(null);
    const [afterPrintCount, setAfterPrintCount] = useState(0);

    const handlePrint = useReactToPrint({
        contentRef,
        copyShadowRoots: true,
        // `/?ignoreGlobalStyles` prints without the page's global styles
        ignoreGlobalStyles: new URLSearchParams(window.location.search).has("ignoreGlobalStyles"),
        documentTitle: "e2e-document-title",
        onAfterPrint: () => {
            // Lets tests check that onAfterPrint ran after print()
            (window as Window & { __afterPrintAt?: number }).__afterPrintAt = performance.now();
            setAfterPrintCount((count) => count + 1);
        },
    });

    // Fonts that nothing in the printed content uses, as with an app-wide list of fonts. Browsers
    // never load an unused FontFace on their own. Tests make the "missing" font's request fail
    const handlePrintUnusedFont = useReactToPrint({
        contentRef,
        fonts: [{ family: "E2E Unused Font", source: "url(https://fonts.e2e.test/unused.woff2)" }],
    });
    const handlePrintMissingFont = useReactToPrint({
        contentRef,
        fonts: [{ family: "E2E Missing Font", source: "url(https://fonts.e2e.test/missing.woff2)" }],
    });
    // Prints a bare Text node, which `ContentNode` allows as content
    const handlePrintText = useReactToPrint({});
    // Same content, but with a `bodyClass` full of irregular whitespace (as can come from
    // template-literal or conditionally-joined class strings)
    const handlePrintWithBodyClass = useReactToPrint({
        contentRef,
        bodyClass: "  print-body\tprint-fixture   is-printing\n",
    });

    // Content whose root node is itself a <canvas> or a <select>
    const handlePrintCanvasRoot = useReactToPrint({ contentRef: canvasRef });
    const handlePrintSelectRoot = useReactToPrint({ contentRef: selectRef });
    // Content whose root node is itself a shadow host
    const handlePrintShadowHostRoot = useReactToPrint({ copyShadowRoots: true });
    // Videos whose sources are `<source>` children. Tests make `missing-*.webm` fail
    const videoSourcesRef = useRef<HTMLVideoElement>(null);
    const videoMissingSourcesRef = useRef<HTMLVideoElement>(null);
    const handlePrintVideoSources = useReactToPrint({ contentRef: videoSourcesRef });
    const handlePrintVideoMissingSources = useReactToPrint({ contentRef: videoMissingSourcesRef });
    const videoUnsupportedSourcesRef = useRef<HTMLVideoElement>(null);
    const handlePrintVideoUnsupportedSources = useReactToPrint({ contentRef: videoUnsupportedSourcesRef });

    return (
        <div>
            <button id="print-button" onClick={() => handlePrint()}>
                Print
            </button>
            <button id="print-unused-font-button" onClick={() => handlePrintUnusedFont()}>
                Print with an unused font
            </button>
            <button id="print-missing-font-button" onClick={() => handlePrintMissingFont()}>
                Print with a font that fails to load
            </button>
            <button id="print-text-button" onClick={() => handlePrintText(() => document.createTextNode("Printable text node"))}>
                Print text node
            </button>
            <button id="print-body-class-button" onClick={() => handlePrintWithBodyClass()}>
                Print with bodyClass
            </button>
            <button id="print-canvas-root-button" onClick={() => handlePrintCanvasRoot()}>
                Print the canvas
            </button>
            <button id="print-select-root-button" onClick={() => handlePrintSelectRoot()}>
                Print the select
            </button>
            <button id="print-shadow-host-root-button" onClick={() => handlePrintShadowHostRoot(() => document.getElementById("shadow-host"))}>
                Print the shadow host
            </button>
            <button id="print-video-sources-button" onClick={() => handlePrintVideoSources()}>
                Print a video with &lt;source&gt; children
            </button>
            <button id="print-video-missing-sources-button" onClick={() => handlePrintVideoMissingSources()}>
                Print a video whose &lt;source&gt; children all fail
            </button>
            <button id="print-video-unsupported-sources-button" onClick={() => handlePrintVideoUnsupportedSources()}>
                Print a video whose &lt;source&gt; children are all of an unsupported type
            </button>
            <PaintedCanvas canvasRef={canvasRef} />
            {/* `preload="none"`, which the clone copies, so the clone starts loading only once the
                print iframe has loaded and the library sets `preload="auto"` */}
            <video id="video-sources" ref={videoSourcesRef} preload="none">
                <source src="/missing-1.webm" type="video/webm" />
                <source src="/video.webm" type="video/webm" />
            </video>
            <video id="video-missing-sources" ref={videoMissingSourcesRef} preload="none">
                <source src="/missing-1.webm" type="video/webm" />
                <source src="/missing-2.webm" type="video/webm" />
            </video>
            {/* Sources of a type no browser plays fail without a request, as soon as the clone starts
                trying them, which is before the print iframe has loaded */}
            <video id="video-unsupported-sources" ref={videoUnsupportedSourcesRef}>
                <source src="/unsupported-1.e2e" type="video/x-e2e-unsupported" />
                <source src="/unsupported-2.e2e" type="video/x-e2e-unsupported" />
            </video>
            <select id="root-select" ref={selectRef} defaultValue="first">
                <option value="first">First</option>
                <option value="second">Second</option>
                <option value="third">Third</option>
            </select>
            <div id="after-print-count" data-count={afterPrintCount}>
                {afterPrintCount}
            </div>
            <div ref={contentRef} className="printable" id="printable">
                <h1>Printable heading</h1>
                <p>Some printable content</p>
                <div className="adopted-document" id="adopted-document">Adopted document styles</div>
                <ShadowWidget />
            </div>
        </div>
    );
}

createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <App />
    </StrictMode>,
);
