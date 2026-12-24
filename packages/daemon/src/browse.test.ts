import { afterAll, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { listCheckout } from "./browse.js";
import type { Call } from "./handlers/index.js";
import { sessionHandlers } from "./handlers/session.js";

const root = realpathSync(mkdtempSync(path.join(tmpdir(), "maalem-browse-")));
const git = (...a: string[]) => execFileSync("git", ["-C", root, ...a], { encoding: "utf8" });
const put = (p: string, text: string) => { mkdirSync(path.dirname(path.join(root, p)), { recursive: true }); writeFileSync(path.join(root, p), text); };
beforeAll(() => {
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.test");
  git("config", "user.name", "t");
  for (const f of ["a.ts", "b.ts", "src/c.ts", "far/away.ts"]) put(f, "one\n");
  put(".gitignore", "secret\n");
  git("add", ".");
  git("commit", "-qm", "init");
});
afterAll(() => rmSync(root, { recursive: true }));

test("what is on disk: changed and new files told apart, deleted, ignored and left out ones not listed", async () => {
  put("a.ts", "two\n");
  put("new é.ts", "new\n");
  put("secret", "x\n");
  unlinkSync(path.join(root, "b.ts"));
  expect(await listCheckout(root)).toEqual({ files: [".gitignore", "a.ts", "far/away.ts", "new é.ts", "src/c.ts"], changed: { "a.ts": "M", "new é.ts": "A" } });
  expect((await listCheckout(root, "HEAD", (f) => `api/${f}`)).changed).toEqual({ "api/a.ts": "M", "api/new é.ts": "A" });
  git("checkout", "-q", "--", ".");
  git("sparse-checkout", "set", "src");
  expect((await listCheckout(root)).files).toEqual([".gitignore", "a.ts", "b.ts", "new é.ts", "src/c.ts"]);
  git("sparse-checkout", "disable");
});

test("a file git is told to ignore the changes of is still listed", async () => {
  git("update-index", "--skip-worktree", "a.ts");
  expect((await listCheckout(root)).files).toContain("a.ts");
  git("update-index", "--no-skip-worktree", "a.ts");
});

test("the list a page already has is not sent again, what changed is", async () => {
  const sent: { files?: string[]; tag?: string; changed?: object }[] = [];
  let files = ["a.ts", "b.ts"];
  const call = { s: { id: "s1", listFiles: async () => ({ files, changed: { "a.ts": "M" } }) }, reply: (m: object) => sent.push(m) } as unknown as Call & { s: never };
  const ask = async (known?: string) => (await sessionHandlers.files({ t: "files", session: "s1", known }, call), sent.at(-1)!);
  const first = await ask();
  expect(first.files).toEqual(files);
  const again = await ask(first.tag);
  expect(again.files).toBeUndefined();
  expect(again.changed).toEqual({ "a.ts": "M" });
  files = [...files, "c.ts"];
  expect((await ask(first.tag)).files).toEqual(files);
});

test("a file in conflict is listed once", async () => {
  git("switch", "-qc", "other");
  put("a.ts", "theirs\n");
  git("commit", "-qam", "theirs");
  git("switch", "-q", "main");
  put("a.ts", "ours\n");
  git("commit", "-qam", "ours");
  expect(() => execFileSync("git", ["-C", root, "merge", "-q", "other"], { stdio: "ignore" })).toThrow();
  expect((await listCheckout(root)).files.filter((f) => f === "a.ts")).toEqual(["a.ts"]);
});
