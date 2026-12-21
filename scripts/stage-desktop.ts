/**
 * Prepares what the packaged desktop app ships next to the Electron shell (run from packages/desktop):
 *
 *   stage/daemon/daemon.js        the daemon and all its dependencies, bundled for Bun
 *   stage/daemon/node_modules/    the Claude adapter (a Node program, spawned as a separate process) with its dependencies
 *   stage/ui/                     the built UI
 *   stage/bin/bun[.exe]           the Bun runtime of the machine that runs this script (CI builds each OS natively)
 *
 * electron-builder then copies these into the app's resources/ (see "build.extraResources").
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dir, "..");
const stage = path.resolve("stage");
const run = (cmd: string[], cwd = root) => {
  const r = Bun.spawnSync(cmd, { cwd, stdout: "inherit", stderr: "inherit" });
  if (r.exitCode !== 0) throw new Error(`${cmd.join(" ")} failed`);
};

if (!existsSync(path.join(root, "packages/ui/dist/index.html"))) run(["bun", "run", "build:ui"]);
rmSync(stage, { recursive: true, force: true });
mkdirSync(path.join(stage, "daemon"), { recursive: true });
mkdirSync(path.join(stage, "bin"), { recursive: true });

// 1. the daemon. The adapter stays external: it is spawned as its own process from node_modules.
const ADAPTER = "@agentclientprotocol/claude-agent-acp";
run(["bun", "build", "packages/daemon/src/main.ts", "--target=bun", `--external=${ADAPTER}`, "--outfile", path.join(stage, "daemon/daemon.js")]);

// 2. the adapter, installed on its own at the version the claude-code extension pins
const pin = JSON.parse(readFileSync(path.join(root, "extensions/claude-code/package.json"), "utf8")).dependencies[ADAPTER] as string;
writeFileSync(path.join(stage, "daemon/package.json"), JSON.stringify({ name: "maalem-daemon-runtime", private: true, dependencies: { [ADAPTER]: pin } }));
run(["bun", "install", "--production", "--ignore-scripts"], path.join(stage, "daemon"));
// The adapter is started by its path, never through a command of `.bin`. Those links break once the app is packed (macOS `xattr` and codesign choke on them).
rmSync(path.join(stage, "daemon/node_modules/.bin"), { recursive: true, force: true });

// 3. the UI and the runtime
cpSync(path.join(root, "packages/ui/dist"), path.join(stage, "ui"), { recursive: true });
cpSync(process.execPath, path.join(stage, "bin", process.platform === "win32" ? "bun.exe" : "bun"));
console.log(`staged in ${stage}`);
