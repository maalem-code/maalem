// The desktop app and the daemon it starts: quitting waits for a clean stop, opening the app again meanwhile starts it over, the
// session comes back by itself, and a daemon that cannot start does not keep the app from quitting. Scripted agent, no model needed.
// usage: bun run e2e:desktop   (opens a window for a few seconds; needs `bun run build:ui` and the Electron binary)
//        MAALEM_APP=<path of a packaged executable> tests that one instead of the sources (without the failed start)
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { Database } from "bun:sqlite";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { Wire } from "./lib/wire.js";

if (process.platform === "win32") throw new Error("not written for Windows yet: it slows the daemon with a shell script and quits with a signal");
const PORT = 4390 + Math.floor(Math.random() * 8);
const DEBUG = PORT + 20;
const root = mkdtempSync(path.join(os.tmpdir(), "maalem-desktop-"));
const [data, repo, profile] = ["data", "app", "profile"].map((d) => path.join(root, d)) as [string, string, string];
for (const d of [data, repo]) mkdirSync(d);
const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a]);
git("init", "-q", "-b", "main");
git("config", "user.email", "t@example.test");
git("config", "user.name", "t");
writeFileSync(path.join(repo, "README.md"), "# app\n");
git("add", ".");
git("commit", "-q", "-m", "init");
writeFileSync(path.join(data, "config.json"), JSON.stringify({ extensions: { config: { "acp-custom": { agents: [{ id: "scripted", label: "Scripted agent", command: "bun", args: [path.resolve("packages/daemon/fixtures/scripted-agent.ts")] }] } } } }));

// a Bun whose exit comes 3 s late, as a daemon with much to save
const exits = path.join(root, "exits.log");
const slowBun = path.join(root, "slow-bun");
writeFileSync(slowBun, `#!/bin/sh\n"${process.execPath}" "$@"\nc=$?\nsleep 3\necho "exit $c" >> "${exits}"\nexit $c\n`);
chmodSync(slowBun, 0o755);
const brokenBun = path.join(root, "broken-bun");
writeFileSync(brokenBun, "not executable");

const packaged = process.env.MAALEM_APP;
const electron = packaged ?? (createRequire(path.resolve("packages/desktop/package.json"))("electron") as string);
const launch = (bun: string) =>
  spawn(electron, [...(packaged ? [] : [path.resolve("packages/desktop")]), `--user-data-dir=${profile}`], { env: { ...process.env, PORT: String(PORT), MAALEM_DATA: data, MAALEM_BUN: bun, MAALEM_OWNER: "Tester", MAALEM_DEBUG_PORT: String(DEBUG) }, stdio: ["ignore", "pipe", "inherit"] });

let failed = 0;
const check = (ok: boolean, what: string, extra = "") => (console.log(`${ok ? "PASS" : "FAIL"}  ${what}${ok ? "" : ` ${extra}`}`), ok || failed++);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const up = () => fetch(`http://127.0.0.1:${PORT}/api/config`, { signal: AbortSignal.timeout(500) }).then((r) => r.status === 401, () => false);
async function until(what: string, ok: () => boolean | Promise<boolean>, ms = 20_000) {
  for (const t = Date.now(); !(await ok()); await wait(50)) if (Date.now() - t > ms) throw new Error(`timeout waiting for: ${what}`);
}
const gone = (c: ChildProcess) => c.exitCode !== null || c.signalCode !== null;
/**
 * The app's main processes on our profile (a relaunched one is not our child). An AppImage also has a process that serves its files, with the
 * same arguments under the image's own name: ending that one takes the files away from the running app, which crashes or hangs.
 */
const mains = () =>
  execFileSync("ps", ["-axo", "pid=,command="], { encoding: "utf8" })
    .split("\n")
    .filter((l) => l.includes(`--user-data-dir=${profile}`) && !l.includes("--type=") && !l.includes(".AppImage --"))
    .map((l) => Number.parseInt(l, 10));
/** The page of the app's window, through its debugging port. */
const shown = () => fetch(`http://127.0.0.1:${DEBUG}/json/list`, { signal: AbortSignal.timeout(500) }).then(async (r) => ((await r.json()) as { type: string; title: string; url: string; webSocketDebuggerUrl: string }[]).find((t) => t.type === "page"), () => undefined);
/** With the keyboard: the page has no script to call. Quit is its first button. */
async function clickQuit() {
  const ws = new WebSocket((await shown())!.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  const key = (type: string, k: string, code: number, text?: string) => ws.send(JSON.stringify({ id: ++calls, method: "Input.dispatchKeyEvent", params: { type, key: k, code: k, windowsVirtualKeyCode: code, ...(text ? { text } : {}) } }));
  for (const [k, code, text] of [["Tab", 9], ["Enter", 13, "\r"]] as const) { key("keyDown", k, code, text); key("keyUp", k, code); await wait(200); }
  ws.close();
}
let calls = 0;
const page = async () => {
  const p = new Wire({ port: PORT, token: readFileSync(path.join(data, "owner.token"), "utf8").trim() });
  await p.opened();
  return p;
};

try {
  if (!packaged) {
    const broken = launch(brokenBun);
    await until("the reason of the failed start", async () => /could not start|pas pu démarrer/.test((await shown())?.title ?? ""), 10_000);
    check(true, "a daemon that cannot start is reported in a window");
    broken.kill("SIGTERM"); // as "Quit" does
    await until("the app to quit after a failed start", () => gone(broken), 5_000);
    check(true, "and the app still quits");

    const db = new Database(path.join(data, "maalem.db"));
    db.exec("PRAGMA user_version = 9999");
    db.close();
    const old = launch(process.execPath);
    await until("the advice to update", async () => /Update Maalem|Mettez Maalem à jour/.test((await shown())?.title ?? ""), 10_000);
    check(true, "data written by a newer version: the app says to update");
    await clickQuit();
    await until("the app to quit from its button", () => gone(old), 5_000);
    check(true, "its Quit button works");
    rmSync(path.join(data, "maalem.db"));

    const lost = launch(process.execPath);
    await until("daemon", up);
    await until("the page", async () => (await shown())?.url.startsWith(`http://127.0.0.1:${PORT}`) ?? false);
    const [daemon] = execFileSync("ps", ["-axo", "pid=,ppid=,command="], { encoding: "utf8" }).split("\n").map((l) => l.trim().split(/\s+/)).filter((l) => Number(l[1]) === lost.pid && l.includes("--stdin-control"));
    process.kill(Number(daemon![0]), "SIGKILL");
    await until("the reason", async () => /Maalem stopped|Maalem s.*est arrêté/.test((await shown())?.title ?? ""), 10_000);
    check(true, "a daemon that goes away takes the window's page with it, and the app says why");
    await clickQuit();
    await until("the app to quit", () => gone(lost), 5_000);
    check(true, "and can be quit");
  }

  const first = launch(slowBun);
  await until("daemon", up);
  let p = await page();
  p.send({ t: "workspace_create", name: "demo" });
  await p.until("workspace", () => p.workspaces.length > 0);
  const id = p.workspaces[0]!.id;
  p.send({ t: "workspace_add_repo", id, path: repo });
  p.send({ t: "hello", workspaceId: id, cursors: {} });
  await p.until("repository", () => p.workspaces[0]!.repoIds.length === 1);
  p.send({ t: "create", workspaceId: id, agent: "scripted" });
  await p.until("session", () => p.sessions[0]?.state === "idle");
  p.ws.close();
  await wait(1000); // the window has loaded

  first.kill("SIGTERM"); // Electron quits the app on it, as the menu does
  await wait(1000);
  check(!gone(first), "the app waits for its daemon");
  // the person opens the app again meanwhile; on macOS that reaches the running app instead of starting a second one
  if (packaged && process.platform === "darwin") execFileSync("open", ["--env", `PORT=${PORT}`, "--env", `MAALEM_DATA=${data}`, path.resolve(packaged, "../../.."), "--args", `--user-data-dir=${profile}`]);
  else launch(slowBun);
  await until("quit", () => gone(first));
  check(readFileSync(exits, "utf8").trim() === "exit 0", "it quits once the daemon has stopped cleanly", readFileSync(exits, "utf8"));
  await until("the app to come back", up);
  check(true, "opened again during the stop, the app starts over afterwards");
  p = await page();
  p.send({ t: "hello", workspaceId: id, cursors: {} });
  await p.until("session back", () => p.sessions[0]?.state === "idle", 20_000);
  check(true, "the session comes back by itself");
  p.ws.close();
} catch (e) {
  check(false, e instanceof Error ? e.message : String(e));
} finally {
  for (const pid of mains()) process.kill(pid, "SIGTERM");
  await until("every app process to end", () => mains().length === 0).catch((e) => {
    check(false, e.message);
    for (const pid of mains()) process.kill(pid, "SIGKILL");
  });
  const ends = existsSync(exits) ? readFileSync(exits, "utf8").trim().split("\n") : [];
  check(ends.every((l) => l === "exit 0") && !(await up()), "the app that came back stops its daemon too", ends.join(", "));
}
console.log(failed ? `\n${failed} CHECK(S) FAILED` : "\nALL CHECKS PASSED");
process.exit(failed ? 1 : 0);
