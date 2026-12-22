// The desktop app and the daemon it starts: quitting waits for a clean stop, opening the app again meanwhile starts it over, the
// session comes back by itself, and a daemon that cannot start does not keep the app from quitting. Scripted agent, no model needed.
// usage: bun run e2e:desktop   (opens a window for a few seconds; needs `bun run build:ui` and the Electron binary)
//        MAALEM_APP=<path of a packaged executable> tests that one instead of the sources (without the failed start)
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { Wire } from "./lib/wire.js";

if (process.platform === "win32") throw new Error("not written for Windows yet: it slows the daemon with a shell script and quits with a signal");
const PORT = 4390 + Math.floor(Math.random() * 8);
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
// an error box waits for a click: print it instead
const noBoxes = path.join(root, "no-boxes.cjs");
writeFileSync(noBoxes, `require("electron").dialog.showErrorBox = (t, m) => console.log("[box]", t, m);`);

const packaged = process.env.MAALEM_APP;
const electron = packaged ?? (createRequire(path.resolve("packages/desktop/package.json"))("electron") as string);
const launch = (bun: string) =>
  spawn(electron, [...(packaged ? [] : ["-r", noBoxes, path.resolve("packages/desktop")]), `--user-data-dir=${profile}`], { env: { ...process.env, PORT: String(PORT), MAALEM_DATA: data, MAALEM_BUN: bun, MAALEM_OWNER: "Tester" }, stdio: ["ignore", "pipe", "inherit"] });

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
    .filter((l) => l.includes(`--user-data-dir=${profile}`) && !l.includes("--type=") && !/^\s*\d+ \S+\.AppImage /.test(l))
    .map((l) => Number.parseInt(l, 10));
const page = async () => {
  const p = new Wire({ port: PORT, token: readFileSync(path.join(data, "owner.token"), "utf8").trim() });
  await p.opened();
  return p;
};

try {
  if (!packaged) {
    const broken = launch(brokenBun);
    let out = "";
    broken.stdout!.on("data", (d) => (out += d));
    await until("the app to quit by itself after a failed start", () => gone(broken), 10_000);
    check(out.includes("[box] Maalem The daemon could not start"), "a daemon that cannot start is reported, and the app still quits", out);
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
