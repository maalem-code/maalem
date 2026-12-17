/** Deciding whether a newer release exists. Pure functions: the Electron glue is in updater.ts. */

export interface Version {
  major: number;
  minor: number;
  patch: number;
  /** Empty for a final release. */
  pre: string[];
}

export function parseVersion(tag: string): Version | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/.exec(tag.trim());
  return m ? { major: +m[1]!, minor: +m[2]!, patch: +m[3]!, pre: m[4] ? m[4].split(".") : [] } : null;
}

/** Negative when a < b (semver precedence; a pre-release is older than its release). */
export function compareVersions(a: Version, b: Version): number {
  for (const k of ["major", "minor", "patch"] as const) if (a[k] !== b[k]) return a[k] - b[k];
  if (!a.pre.length || !b.pre.length) return b.pre.length - a.pre.length;
  for (let i = 0; i < Math.max(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i];
    const y = b.pre[i];
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny) {
      if (+x !== +y) return +x - +y;
    } else if (nx !== ny) return nx ? -1 : 1;
    else if (x !== y) return x < y ? -1 : 1;
  }
  return 0;
}

export interface GithubRelease {
  tag_name: string;
  html_url: string;
  draft?: boolean;
  prerelease?: boolean;
  body?: string | null;
}
export interface Available {
  version: string;
  url: string;
  notes: string;
}

/** The newest published release that is newer than `current`; drafts never, pre-releases only when allowed. */
export function newestRelease(releases: GithubRelease[], current: string, allowPrerelease: boolean): Available | null {
  const cur = parseVersion(current);
  if (!cur) return null;
  let best: { v: Version; r: GithubRelease } | null = null;
  for (const r of releases) {
    if (r.draft || (r.prerelease && !allowPrerelease)) continue;
    const v = parseVersion(r.tag_name);
    if (!v || compareVersions(v, cur) <= 0) continue;
    if (!best || compareVersions(v, best.v) > 0) best = { v, r };
  }
  return best ? { version: best.r.tag_name.replace(/^v/, ""), url: best.r.html_url, notes: (best.r.body ?? "").slice(0, 1500) } : null;
}

export type UpdateMode = "auto" | "notify" | "off";

/**
 * How far an update can go on this installation.
 * - auto: download and install from inside the app (electron-updater). Needs a format that can replace itself:
 *   Windows installer, Linux AppImage, and macOS only when the app is code-signed (Squirrel.Mac refuses unsigned updates).
 * - notify: tell the person and open the download page (deb packages, unsigned macOS builds).
 * - off: running from sources.
 */
export function updateMode(o: { packaged: boolean; platform: string; appImage: boolean; signed: boolean }): UpdateMode {
  if (!o.packaged) return "off";
  if (o.platform === "win32") return "auto";
  if (o.platform === "linux") return o.appImage ? "auto" : "notify";
  if (o.platform === "darwin") return o.signed ? "auto" : "notify";
  return "notify";
}
