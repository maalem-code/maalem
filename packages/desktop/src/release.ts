/** What the release scripts decide, without running anything: `scripts/release-desktop.ts` is the glue. Not part of the app. */
import { compareVersions, parseVersion } from "./updatecheck.js";

type Env = Record<string, string | undefined>;

const MAC = ["CSC_LINK", "CSC_KEY_PASSWORD", "APPLE_API_KEY", "APPLE_API_KEY_ID", "APPLE_API_ISSUER"];
const WINDOWS = ["WIN_CSC_LINK", "WIN_CSC_KEY_PASSWORD"];

export interface Signing {
  signed: boolean;
  /** For electron-builder's command line. */
  args: string[];
  /** The secrets this platform may see. The others are withheld: on Windows, electron-builder would fall back to the Apple certificate. */
  secrets: Env;
}

/**
 * Every secret there: sign. None: build unsigned, so that a fork works out of the box. Only some: refuse, because a release that
 * silently lost its signature could not update the installed apps any more.
 */
export function signingFor(platform: string, env: Env): Signing {
  const names = platform === "darwin" ? MAC : platform === "win32" ? WINDOWS : [];
  const missing = names.filter((n) => !env[n]);
  if (missing.length && missing.length < names.length) throw new Error(`signing is half configured, missing: ${missing.join(", ")}`);
  const signed = names.length > 0 && missing.length === 0;
  const secrets: Env = Object.fromEntries([...MAC, ...WINDOWS].map((n) => [n, signed && names.includes(n) ? env[n] : undefined]));
  if (signed) return { signed, args: ["-c.forceCodeSigning=true"], secrets };
  // ad hoc: seals the whole bundle, otherwise macOS calls the app damaged
  return { signed, args: platform === "darwin" ? ["-c.mac.identity=-"] : [], secrets };
}

/** The version a tag releases. Only `v1.2.3`: a preview is a GitHub pre-release of a plain version, promoted without rebuilding. */
export function releaseVersion(tag: string, published: string[]): string {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error(`${tag} is not a release tag (v1.2.3)`);
  const v = parseVersion(tag)!;
  const newer = published.filter((t) => t !== tag).find((t) => {
    const p = parseVersion(t);
    return p && compareVersions(p, v) >= 0;
  });
  if (newer) throw new Error(`${tag} is not newer than ${newer}: installed apps would never be offered it`);
  return tag.slice(1);
}

export interface ReleaseFile {
  size: number;
  sha512: string;
}

/** The files each update manifest must offer (`latest*.yml` of electron-builder). */
const MANIFESTS: Record<string, string[]> = {
  "latest.yml": ["win-x64.exe"],
  "latest-mac.yml": ["mac-arm64.zip", "mac-x64.zip"],
  "latest-linux.yml": ["linux-x86_64.AppImage"],
};
/** Without them an update downloads everything instead of what changed. The AppImage carries its own. */
const BLOCKMAPS = ["win-x64.exe", "mac-arm64.zip", "mac-x64.zip"].map((f) => `${f}.blockmap`);
const INSTALLERS = ["mac-arm64.dmg", "mac-x64.dmg", "linux-amd64.deb", "win-x64.zip"];

/** What is wrong with the files about to be released; empty when an installed app can update from them. */
export function releaseProblems(version: string, manifests: Record<string, string>, files: Record<string, ReleaseFile>): string[] {
  const problems: string[] = [];
  const named = (suffix: string) => `Maalem-${version}-${suffix}`;
  for (const [name, wanted] of Object.entries(MANIFESTS)) {
    const text = manifests[name];
    if (text === undefined) {
      problems.push(`${name} is missing`);
      continue;
    }
    const said = /^version: ['"]?([^'"\s]+)/m.exec(text)?.[1];
    if (said !== version) problems.push(`${name} announces ${said}, not ${version}`);
    const offered = [...text.matchAll(/^ {2}- url: (.+)\n {4}sha512: (.+)\n {4}size: (\d+)/gm)].map((m) => ({ url: m[1]!.trim(), sha512: m[2]!.trim(), size: Number(m[3]) }));
    for (const suffix of wanted) if (!offered.some((f) => f.url === named(suffix))) problems.push(`${name} does not offer ${named(suffix)}`);
    for (const f of offered) {
      const real = files[f.url];
      if (!real) problems.push(`${name} offers ${f.url}, which is not there`);
      else if (real.size !== f.size || real.sha512 !== f.sha512) problems.push(`${f.url} is not the file ${name} describes`);
    }
  }
  for (const suffix of [...INSTALLERS, ...BLOCKMAPS]) if (!files[named(suffix)]) problems.push(`${named(suffix)} is missing`);
  return problems;
}
