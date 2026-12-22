/**
 * What the Release workflow runs (docs/RELEASING.md). The decisions are in packages/desktop/src/release.ts, tested there.
 *
 *   bun scripts/release-desktop.ts version <tag>          prints the version of a release tag, or fails (needs `gh`)
 *   bun scripts/release-desktop.ts package <version>      installers of this OS in packages/desktop/release, signed if the secrets are there
 *   bun scripts/release-desktop.ts package-old <version>  only what the update test starts from, in packages/desktop/release-old
 *   bun scripts/release-desktop.ts check <version> <dir>  are these the files of a complete release?
 *
 * `package*` expect `bun run build && bun run stage` to have run in packages/desktop.
 */
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { type ReleaseFile, releaseProblems, releaseVersion, signingFor } from "../packages/desktop/src/release.js";

const desktop = path.resolve(import.meta.dir, "../packages/desktop");
const run = (cmd: string[], env: Record<string, string | undefined> = process.env) => {
  const r = Bun.spawnSync(cmd, { cwd: desktop, env, stdout: "inherit", stderr: "inherit" });
  if (r.exitCode !== 0) throw new Error(`${cmd.slice(0, 3).join(" ")} failed`);
};

function version(tag: string) {
  const r = Bun.spawnSync(["gh", "release", "list", "--exclude-drafts", "--limit", "100", "--json", "tagName", "--jq", ".[].tagName"], { stderr: "inherit" });
  if (r.exitCode !== 0) throw new Error("cannot list the published releases");
  console.log(releaseVersion(tag, r.stdout.toString().split("\n").filter(Boolean)));
}

function pack(v: string, old: boolean) {
  const out = old ? "release-old" : "release";
  rmSync(path.join(desktop, out), { recursive: true, force: true });
  const signing = signingFor(process.platform, process.env);
  const env: Record<string, string | undefined> = { ...process.env, ...signing.secrets, ...(signing.signed ? {} : { CSC_IDENTITY_AUTO_DISCOVERY: "false" }) };
  const targets = {
    darwin: old ? ["--mac", "zip", `--${process.arch}`] : ["--mac", "--arm64", "--x64"],
    linux: old ? ["--linux", "AppImage", `--${process.arch}`] : ["--linux", `--${process.arch}`],
    win32: old ? ["--win", "nsis", "--x64"] : ["--win", "--x64"],
  }[process.platform as "darwin" | "linux" | "win32"];
  // a fork's app updates from the fork
  const [owner, repo] = (process.env.GITHUB_REPOSITORY ?? "").split("/");
  const feed = owner && repo ? [`-c.publish.owner=${owner}`, `-c.publish.repo=${repo}`] : [];
  console.log(signing.signed ? "signing with the configured certificate" : "::warning::no signing secrets for this platform: building unsigned");

  const keyDir = mkdtempSync(path.join(os.tmpdir(), "maalem-key-"));
  try {
    if (env.APPLE_API_KEY) {
      // the secret is the content of the .p8 file, electron-builder wants its path
      const file = path.join(keyDir, "key.p8");
      writeFileSync(file, env.APPLE_API_KEY, { mode: 0o600 });
      env.APPLE_API_KEY = file;
    }
    run([process.execPath, "x", "electron-builder", ...targets, "--publish", "never", `-c.extraMetadata.version=${v}`, `-c.directories.output=${out}`, ...feed, ...signing.args, ...(signing.signed && !old ? [] : ["-c.mac.notarize=false"]), ...(old ? ["-c.extraMetadata.maalemUpdateTest=true"] : [])], env);
  } finally {
    rmSync(keyDir, { recursive: true, force: true });
  }
  if (process.platform !== "darwin") return;
  for (const dir of readdirSync(path.join(desktop, out)).filter((d) => /^mac(-|$)/.test(d))) {
    const bundle = path.join(desktop, out, dir, "Maalem.app");
    run(["codesign", "--verify", "--deep", "--strict", bundle]);
    // one machine packages both: a program of the other architecture would only fail on somebody's Mac
    const arch = dir === "mac" ? "x86_64" : "arm64";
    const adapter = path.join(bundle, "Contents/Resources/daemon/node_modules/@anthropic-ai", `claude-agent-sdk-darwin-${arch === "arm64" ? "arm64" : "x64"}`, "claude");
    for (const program of [path.join(bundle, "Contents/MacOS/Maalem"), path.join(bundle, "Contents/Resources/bun"), adapter]) run(["lipo", program, "-verify_arch", arch]);
    if (!signing.signed || old) continue;
    run(["xcrun", "stapler", "validate", bundle]);
    run(["spctl", "--assess", "--type", "execute", "--verbose", bundle]); // what Gatekeeper will say
  }
}

async function check(v: string, dir: string) {
  const files: Record<string, ReleaseFile> = {};
  const manifests: Record<string, string> = {};
  for (const name of readdirSync(dir)) {
    const file = path.join(dir, name);
    if (name.endsWith(".yml")) manifests[name] = readFileSync(file, "utf8");
    else {
      const hash = createHash("sha512");
      for await (const chunk of Bun.file(file).stream()) hash.update(chunk);
      files[name] = { size: statSync(file).size, sha512: hash.digest("base64") };
    }
  }
  const problems = releaseProblems(v, manifests, files);
  if (problems.length) throw new Error(`not releasable:\n  ${problems.join("\n  ")}`);
  console.log(`${Object.keys(files).length} files, every manifest matches`);
}

const [command, a, b] = process.argv.slice(2);
try {
  if (command === "version" && a) version(a);
  else if (command === "package" && a) pack(a, false);
  else if (command === "package-old" && a) pack(a, true);
  else if (command === "check" && a && b) await check(a, b);
  else throw new Error("usage: release-desktop.ts version <tag> | package <version> | package-old <version> | check <version> <dir>");
} catch (e) {
  console.error(`::error::${(e instanceof Error ? e.message : String(e)).replaceAll("\n", "%0A")}`);
  process.exit(1);
}
