#!/usr/bin/env node
// Checks the built package (dist/) the way consumers see it, after `npm run build`:
// - `require` and `import` of "react-to-print" resolve through package.json `exports` and expose
//   the public API
// - React stays external (never bundled, so apps never get a second copy)
// - the published type declarations type-check a small consumer
// - `npm pack` ships only built files, never tests
// Every other test exercises src/, so this is the only check of what is actually published.

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const failures: string[] = [];

function check(condition: boolean, message: string) {
    if (!condition) {
        failures.push(message);
    }
}

// 1. Resolve the package by name. Node resolves a package's own name through its `exports` map
//    ("self-reference"), so these imports go through the same paths consumers use.
const require = createRequire(join(root, "package.json"));
const cjsPath = require.resolve("react-to-print");
check(cjsPath === join(root, "dist/react-to-print.js"), `require resolved to ${cjsPath}`);
const cjs = require("react-to-print");
check(typeof cjs.useReactToPrint === "function", "CJS build does not export useReactToPrint");
check(Object.keys(cjs).join() === "useReactToPrint", `CJS exports: ${Object.keys(cjs).join()}`);

const esmUrl = import.meta.resolve("react-to-print");
check(esmUrl.endsWith("/dist/react-to-print.mjs"), `import resolved to ${esmUrl}`);
const esm = await import("react-to-print");
check(typeof esm.useReactToPrint === "function", "ESM build does not export useReactToPrint");
check(Object.keys(esm).join() === "useReactToPrint", `ESM exports: ${Object.keys(esm).join()}`);

// 2. React is imported, not bundled
const cjsSource = readFileSync(join(root, "dist/react-to-print.js"), "utf8");
const esmSource = readFileSync(join(root, "dist/react-to-print.mjs"), "utf8");
check(/require\("react"\)/.test(cjsSource), "CJS build does not require(\"react\")");
check(/from\s*"react"/.test(esmSource), "ESM build does not import from \"react\"");
for (const [name, source] of [["CJS", cjsSource], ["ESM", esmSource]]) {
    check(!/react\.production|react\.development|__CLIENT_INTERNALS/.test(source), `${name} build bundles React internals`);
}

// 3. A consumer type-checks against the published declarations. The file lives in the package
//    so "react-to-print" resolves through `exports` types, as it does for consumers.
const scratch = mkdtempSync(join(root, ".check-dist-"));
try {
    writeFileSync(join(scratch, "consumer.ts"), [
        'import { useReactToPrint } from "react-to-print";',
        'import type { RefObject } from "react";',
        "declare const contentRef: RefObject<HTMLDivElement | null>;",
        "const print: (content?: () => Element | null) => void = useReactToPrint({",
        "    contentRef,",
        '    documentTitle: () => "Title",',
        "    onAfterPrint: () => undefined,",
        "    printDelay: 0,",
        "});",
        "void print;",
        "",
    ].join("\n"));
    for (const moduleResolution of ["bundler", "node16"]) {
        const result = spawnSync(join(root, "node_modules/.bin/tsc"), [
            "--noEmit", "--strict", "--skipLibCheck", "--types", "react",
            "--module", moduleResolution === "node16" ? "node16" : "esnext",
            "--moduleResolution", moduleResolution,
            join(scratch, "consumer.ts"),
        ], { cwd: root, encoding: "utf8" });
        check(result.status === 0, `consumer fails to type-check (${moduleResolution}):\n${result.stdout}${result.stderr}`);
    }
} finally {
    rmSync(scratch, { recursive: true, force: true });
}

// 4. The published tarball contains only built files
const pack = spawnSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: root, encoding: "utf8" });
check(pack.status === 0, `npm pack failed: ${pack.stderr}`);
if (pack.status === 0) {
    const files: string[] = JSON.parse(pack.stdout)[0].files.map((file: { path: string }) => file.path);
    const allowed = /^(dist\/.+\.(js|mjs|d\.ts)|package\.json|README\.md|LICENSE|CHANGELOG\.md)$/;
    const unexpected = files.filter((file) => !allowed.test(file) || /\.test\.|(^|\/)test\//.test(file));
    check(unexpected.length === 0, `unexpected files in the package: ${unexpected.join(", ")}`);
    check(files.includes("dist/index.d.ts"), "package is missing dist/index.d.ts");
}

if (failures.length > 0) {
    console.error(`check-dist: ${failures.length} problem(s):\n- ${failures.join("\n- ")}`);
    process.exit(1);
}
console.log("check-dist: built package OK (exports, external React, types, contents)");
