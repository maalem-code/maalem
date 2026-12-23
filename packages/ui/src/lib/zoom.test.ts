import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";

/**
 * The interface zoom scales the root font size: a size written in pixels does not follow it. Use rem (Tailwind's scale,
 * or `[1.375rem]`); what must compute pixels (xterm) derives them from the root font size.
 */
const repo = path.resolve(__dirname, "../../../..");
const roots = [path.join(repo, "packages/ui/src"), ...readdirSync(path.join(repo, "extensions")).map((e) => path.join(repo, "extensions", e, "src"))];
const files = (dir: string): string[] => {
  try {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(path.join(dir, e.name)) : /\.(vue|css|ts)$/.test(e.name) && !e.name.endsWith(".test.ts") ? [path.join(dir, e.name)] : []));
  } catch {
    return []; // an extension without sources
  }
};
const FIXED = [
  /(?<![\w-])(text|leading|h|min-h|max-h)-\[\d+(\.\d+)?px\]/, // Tailwind arbitrary pixel sizes
  /font-size\s*[:=]\s*["']?\d+(\.\d+)?(px|["'])/, // CSS or SVG
  /fontSize\s*:\s*\d/, // script
];

describe("interface zoom", () => {
  test("no text or line height is written in pixels", () => {
    const found = roots.flatMap(files).flatMap((f) =>
      readFileSync(f, "utf8").split("\n").flatMap((line, i) => (FIXED.some((r) => r.test(line)) ? [`${path.relative(repo, f)}:${i + 1}`] : [])),
    );
    expect(found).toEqual([]);
  });
});
