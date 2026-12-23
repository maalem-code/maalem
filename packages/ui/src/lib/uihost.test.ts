import { expect, test } from "vitest";
import { mainScript, startFiles } from "./uihost";

const html = `<!doctype html><html><head>
<link rel="icon" href="/favicon.svg">
<script type="module" crossorigin src="/assets/index-AAA.js"></script>
<link rel="modulepreload" crossorigin href="/assets/vendor-BBB.js">
<link rel="stylesheet" crossorigin href="/assets/index-CCC.css">
<link rel="preconnect" href="https://fonts.example">
<link rel="stylesheet" href="https://cdn.example/x.css">
<script src="//evil.example/x.js"></script>
</head><body></body></html>`;

test("the main script is the build's identity", () => {
  expect(mainScript(html)).toBe("/assets/index-AAA.js");
  expect(mainScript("<html></html>")).toBeUndefined();
});

test("start files: own scripts, styles, preloads and icons, nothing from another origin", () => {
  expect(startFiles(html)).toEqual(["/favicon.svg", "/assets/index-AAA.js", "/assets/vendor-BBB.js", "/assets/index-CCC.css"]);
});
