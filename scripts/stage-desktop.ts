/**
 * Prepares what the packaged desktop app ships next to the Electron shell (run from packages/desktop):
 *
 *   stage/ui/                            the built UI
 *   stage/<arch>/daemon/daemon.js        the daemon and all its dependencies, bundled for Bun
 *   stage/<arch>/daemon/node_modules/    the Claude adapter (a Node program, spawned as a separate process) with its dependencies
 *   stage/<arch>/bin/bun[.exe]           the Bun runtime
 *
 * CI builds each OS natively, but one macOS machine packages both architectures: the adapter and Bun are native programs, so each has its own.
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
mkdirSync(stage, { recursive: true });
const archs = process.platform === "darwin" ? ["arm64", "x64"] : [process.arch];

// 1. the daemon. The adapter stays external: it is spawned as its own process from node_modules.
const ADAPTER = "@agentclientprotocol/claude-agent-acp";
run(["bun", "build", "packages/daemon/src/main.ts", "--target=bun", `--external=${ADAPTER}`, "--outfile", path.join(stage, "daemon.js")]);

// 2. the adapter, installed on its own at the version the claude-code extension pins
const pin = JSON.parse(readFileSync(path.join(root, "extensions/claude-code/package.json"), "utf8")).dependencies[ADAPTER] as string;
for (const arch of archs) {
  const dir = path.join(stage, arch);
  mkdirSync(path.join(dir, "bin"), { recursive: true });
  const install = (to: string, name: string, dependencies: Record<string, string>) => {
    mkdirSync(to, { recursive: true });
    writeFileSync(path.join(to, "package.json"), JSON.stringify({ name, private: true, dependencies }));
    run(["bun", "install", "--production", "--ignore-scripts", `--os=${process.platform}`, `--cpu=${arch}`], to);
  };
  install(path.join(dir, "daemon"), "maalem-daemon-runtime", { [ADAPTER]: pin });
  // The adapter is started by its path, never through a command of `.bin`. Those links break once the app is packed (macOS `xattr` and codesign choke on them).
  rmSync(path.join(dir, "daemon/node_modules/.bin"), { recursive: true, force: true });
  cpSync(path.join(stage, "daemon.js"), path.join(dir, "daemon/daemon.js"));

  // 3. the runtime: this machine's own, or the same version for the other architecture from Bun's npm package
  const exe = process.platform === "win32" ? "bun.exe" : "bun";
  if (arch === process.arch) cpSync(process.execPath, path.join(dir, "bin", exe));
  else {
    const name = `@oven/bun-${process.platform}-${arch}`;
    const tmp = path.join(dir, "runtime");
    install(tmp, "maalem-bun-runtime", { [name]: Bun.version });
    cpSync(path.join(tmp, "node_modules", name, "bin", exe), path.join(dir, "bin", exe));
    rmSync(tmp, { recursive: true, force: true });
  }
}
rmSync(path.join(stage, "daemon.js"));

// 4. the UI
cpSync(path.join(root, "packages/ui/dist"), path.join(stage, "ui"), { recursive: true });
console.log(`staged in ${stage}`);
