import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { windowLook } from "./window-look.js";

const ours = readFileSync(path.join(import.meta.dir, "../../ui/index.html"), "utf8");
test("the title bar goes only on macOS, for a page that makes up for it", () => {
  expect(windowLook("darwin", ours)).toMatchObject({ titleBarStyle: "hidden", titleBarOverlay: true });
  expect(windowLook("darwin", "<title>Maalem</title>")).toEqual({}); // an older daemon's page
  expect(windowLook("win32", ours)).toEqual({});
  expect(windowLook("linux", ours)).toEqual({});
});
