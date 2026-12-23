// A real update, from the installer of one version to the next, as a person gets it: install the old one, let it find, download and
// install the new one from a local stand-in for GitHub, then check the version that runs and that the data is still there.
// usage: bun scripts/desktop-update-e2e.ts <dir of the old version> <dir of the new version>
//        both made by `scripts/release-desktop.ts package-old|package`. Linux needs a display (xvfb-run) and FUSE 2.
// It installs into a temporary folder but is not fully contained: macOS and Windows share the updater's cache with an installed Maalem, and
// on Windows the installer writes the registry and starts the new version by itself. So there it only runs in CI.
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { feedRepository, hasLastingSignature } from "../packages/desktop/src/updatecheck.js";
import { Wire } from "./lib/wire.js";

const [oldDir, newDir] = process.argv.slice(2).map((d) => path.resolve(d));
if (!oldDir || !newDir) throw new Error("usage: desktop-update-e2e.ts <old dir> <new dir>");
const platform = process.platform as "darwin" | "linux" | "win32";
if (platform !== "linux" && !process.env.CI) throw new Error("run it in CI: it would touch the Maalem installed on this machine");
const suffix = { darwin: `mac-${process.arch}.zip`, linux: ".AppImage", win32: ".exe" }[platform];
const pick = (dir: string) => {
  const name = readdirSync(dir).find((f) => f.startsWith("Maalem-") && f.endsWith(suffix));
  if (!name) throw new Error(`no Maalem-*${suffix} in ${dir}`);
  return { file: path.join(dir, name), version: /^Maalem-(\d+\.\d+\.\d+)-/.exec(name)![1]! };
};
const from = pick(oldDir);
const to = pick(newDir);

const root = mkdtempSync(path.join(os.tmpdir(), "maalem-update-"));
const [data, home, install] = ["data", "home", "install"].map((d) => path.join(root, d)) as [string, string, string];
for (const d of [data, home, install]) mkdirSync(d);
const PORT = 4370 + Math.floor(Math.random() * 8);

let failed = 0;
const t0 = Date.now();
const check = (ok: boolean, what: string, extra = "") => (console.log(`${ok ? "PASS" : "FAIL"}  [${Math.round((Date.now() - t0) / 1000)}s] ${what}${ok ? "" : ` ${extra}`}`), ok || failed++);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until(what: string, ok: () => boolean | Promise<boolean>, ms: number) {
  for (const t = Date.now(); !(await ok()); await wait(250)) if (Date.now() - t > ms) throw new Error(`timeout waiting for: ${what}`);
}

// ---------- the old version, installed ----------
if (platform === "darwin") execFileSync("ditto", ["-x", "-k", from.file, install]);
else if (platform === "linux") {
  copyFileSync(from.file, path.join(install, path.basename(from.file)));
  chmodSync(path.join(install, path.basename(from.file)), 0o755);
} else execFileSync(from.file, ["/S", `/D=${install}`]);
const resources = platform === "darwin" ? path.join(install, "Maalem.app/Contents/Resources") : path.join(install, "resources");
/** On Linux an update brings a file named after the new version. */
const executable = () => {
  if (platform === "darwin") return path.join(install, "Maalem.app/Contents/MacOS/Maalem");
  if (platform === "win32") return path.join(install, "Maalem.exe");
  return path.join(install, readdirSync(install).find((f) => f.endsWith(".AppImage"))!);
};
if (platform === "darwin") {
  const r = spawnSync("codesign", ["-d", "-r-", path.join(install, "Maalem.app")], { encoding: "utf8" });
  if (!hasLastingSignature(r.stdout + r.stderr)) {
    console.log("SKIP  signed ad hoc: macOS refuses to update this app, which only tells the person about new versions");
    process.exit(0);
  }
}

// ---------- GitHub, as far as the updater can see ----------
const repo = platform === "linux" ? (process.env.GITHUB_REPOSITORY ?? "sntns/maalem") : feedRepository(readFileSync(path.join(resources, "app-update.yml"), "utf8"));
const asked: string[] = [];
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  idleTimeout: 0,
  fetch(req) {
    const { pathname } = new URL(req.url);
    asked.push(pathname);
    if (pathname === `/repos/${repo}/releases`) return Response.json([{ tag_name: `v${to.version}`, html_url: "https://example.invalid/", body: "**Notes**" }]);
    const file = path.join(newDir, path.basename(pathname));
    if (path.dirname(pathname) === `/${repo}/releases/download/v${to.version}` && existsSync(file)) return new Response(Bun.file(file));
    return new Response("not found", { status: 404 });
  },
});

// ---------- the app ----------
let output = "";
const env = { ...process.env, PORT: String(PORT), MAALEM_DATA: data, MAALEM_OWNER: "Tester", MAALEM_UPDATE_FEED: `http://127.0.0.1:${server.port}`, ...(platform === "linux" ? { XDG_CONFIG_HOME: home, XDG_CACHE_HOME: home } : {}) };
const launch = () => {
  // On Linux XDG_CONFIG_HOME is enough, and the version the update starts shares the profile (so the single-instance lock) as it does for real.
  const child = spawn(executable(), platform === "linux" ? [] : [`--user-data-dir=${path.join(home, "profile")}`], { env, stdio: ["ignore", "pipe", "pipe"] });
  for (const s of [child.stdout!, child.stderr!]) s.on("data", (d) => (output += d));
  return child;
};
const gone = (c: ChildProcess) => c.exitCode !== null || c.signalCode !== null;
const running = (): Promise<string> =>
  fetch(`http://127.0.0.1:${PORT}/api/version`, { signal: AbortSignal.timeout(1000) }).then(async (r) => ((await r.json()) as { app: string }).app, () => "");
const page = async () => {
  const p = new Wire({ port: PORT, token: readFileSync(path.join(data, "owner.token"), "utf8").trim() });
  await p.opened();
  return p;
};
/** The installers of macOS and Windows go on after the app has quit. */
const installed = () => {
  try {
    if (platform === "darwin") return execFileSync("plutil", ["-extract", "CFBundleShortVersionString", "raw", path.join(install, "Maalem.app/Contents/Info.plist")], { encoding: "utf8" }).trim() === to.version;
    const v = execFileSync("powershell", ["-NoProfile", "-Command", `(Get-Item '${executable()}').VersionInfo.ProductVersion`], { encoding: "utf8" }).trim();
    return v.startsWith(to.version) && !execFileSync("tasklist", ["/FI", `IMAGENAME eq ${path.basename(to.file)}`], { encoding: "utf8" }).includes("Maalem-");
  } catch {
    return false; // being replaced
  }
};

/** What Linux says of a process: a list, empty when it is gone or somebody else's. */
const procList = (pid: string, file: "environ" | "cmdline") => {
  try {
    return readFileSync(`/proc/${pid}/${file}`, "utf8").split("\0");
  } catch {
    return [];
  }
};

let app = launch();
try {
  await until(`${from.version} to run`, async () => (await running()) === from.version, 60_000);
  check(true, `${from.version} runs`);
  let p = await page();
  p.send({ t: "workspace_create", name: "kept" });
  await p.until("workspace", () => p.workspaces.some((w) => w.name === "kept"));
  p.ws.close();

  await until("the app to quit for the update", () => gone(app) || output.includes("[update] error"), 240_000);
  if (!gone(app)) throw new Error(`the update was refused, and the app ${(await running()) === from.version ? "goes on" : "lost its daemon"}`);
  check(asked.some((a) => a.endsWith(path.basename(to.file))), "it downloaded the new version", asked.join(" "));
  check(!output.includes("did not stop cleanly"), "its daemon stopped cleanly, so its sessions come back");
  if (platform === "linux") await until("the app to start again by itself", async () => (await running()) === to.version, 60_000);
  else {
    await until("the installer to finish", installed, 180_000);
    if (platform === "win32") {
      // the installer has started the new version, outside our environment: ours replaces it
      const started = () => execFileSync("tasklist", ["/FI", "IMAGENAME eq Maalem.exe"], { encoding: "utf8" }).includes("Maalem.exe");
      await until("the installer to start the new version", started, 60_000);
      check(true, "the installer started the new version");
      await until("it to be stopped", () => (spawnSync("taskkill", ["/F", "/T", "/IM", "Maalem.exe"]), !started()), 30_000);
    }
    app = launch();
    await until(`${to.version} to run`, async () => (await running()) === to.version, 60_000);
  }
  check(true, `${to.version} runs, with its own daemon`);
  p = await page();
  await p.until("workspace", () => p.workspaces.some((w) => w.name === "kept"));
  check(true, "the data is still there");
  p.ws.close();
  check(!output.includes("[update] error"), "no update error was shown");
} catch (e) {
  check(false, e instanceof Error ? e.message : String(e));
} finally {
  if (failed) console.log(`--- the app said:\n${output.replace(/mlm_[\w-]+/g, "mlm_…").slice(-6000)}\n--- asked: ${asked.join(" ")}`);
  if (platform === "win32") spawnSync("taskkill", ["/F", "/T", "/IM", "Maalem.exe"]);
  else {
    app.kill("SIGTERM");
    // The one Linux started again is not our child: it is known by our data folder in its environment. Not the process that serves the
    // AppImage's files, which ends by itself after the app: without its files the app would hang and stay behind.
    const servesFiles = (pid: string) => procList(pid, "cmdline")[0]?.endsWith(".AppImage");
    if (platform === "linux") for (const pid of readdirSync("/proc").filter((d) => /^\d+$/.test(d) && Number(d) !== process.pid)) if (procList(pid, "environ").includes(`MAALEM_DATA=${data}`) && !servesFiles(pid)) spawnSync("kill", [pid]);
    await wait(3000);
    if (!gone(app)) app.kill("SIGKILL");
  }
  server.stop(true);
}
console.log(failed ? `\n${failed} CHECK(S) FAILED` : "\nALL CHECKS PASSED");
process.exit(failed ? 1 : 0);
