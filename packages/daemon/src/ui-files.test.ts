import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "bun:test";
import { readUiFile } from "./ui-files.js";

async function build() {
  const root = await mkdtemp(path.join(tmpdir(), "ui-"));
  await mkdir(path.join(root, "assets"));
  await writeFile(path.join(root, "index.html"), "<html></html>");
  await writeFile(path.join(root, "assets", "a.js"), "export {}");
  await writeFile(path.join(path.dirname(root), "secret.txt"), "no");
  return root;
}

test("serves index.html for / and assets with their type", async () => {
  const root = await build();
  expect((await readUiFile(root, "/"))?.data.toString()).toBe("<html></html>");
  expect(await readUiFile(root, "/assets/a.js")).toMatchObject({ mime: "text/javascript; charset=utf-8" });
});

test("never leaves the folder, never lists, never serves a missing file", async () => {
  const root = await build();
  for (const p of ["/../secret.txt", "/assets/../../secret.txt", "/assets", "/assets/", "/nope.js", "/a\0.js", "/..%2fsecret.txt", "/assets\\..\\..\\secret.txt"]) expect(await readUiFile(root, p)).toBeUndefined();
});
