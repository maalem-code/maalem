/** Deciding whether a newer release exists. Pure functions: the Electron glue is in updater.ts. */

export interface Version {
  major: number;
  minor: number;
  patch: number;
  /** Empty for a final release. */
  pre: string[];
}

export function parseVersion(tag: string): Version | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(tag.trim());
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
  tag: string;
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
  return best ? { version: best.r.tag_name.replace(/^v/, ""), tag: best.r.tag_name, url: best.r.html_url, notes: plainNotes(best.r.body ?? "").slice(0, 1500) } : null;
}

/**
 * The release notes as plain text: native dialogs show `detail` verbatim, and GitHub's notes are markdown
 * (`## What's Changed`, `* ` items, `**Full Changelog**`, links, a leading HTML comment). Only what GitHub generates
 * is handled, conservatively: code spans and words holding a `/` (URLs, paths, globs) are set aside before `*` and
 * `**` are removed, and `_` is never touched (snake_case, `__init__`).
 */
export function plainNotes(markdown: string): string {
  // The dialog keeps 1500 characters; the cap bounds the regexes, which are quadratic on unclosed delimiters.
  return markdown
    .slice(0, 10_000)
    .replace(/\r\n?/g, "\n")
    .replace(/^[ \t]*<!--[\s\S]*?-->[ \t]*$/gm, "")
    .split("\n")
    .map((line) => {
      const kept: string[] = [];
      const keep = (s: string) => `\u0000${kept.push(s) - 1}\u0000`;
      // A kept piece may hold earlier ones (a link's URL inside a path), so restoring goes down into it.
      const restore = (s: string): string => s.replace(/\u0000(\d+)\u0000/g, (_, i: string) => restore(kept[Number(i)]!));
      return line
        .replace(/^\s{0,3}#{1,6}\s+/, "")
        .replace(/^(\s*)[*+-]\s+/, "$1• ")
        .replace(/`([^`\n]+)`/g, (_, code: string) => keep(code))
        .replace(/\[([^\]\n]+)\]\((\S+?)\)/g, (_, text: string, url: string) => `${text} (${keep(url)})`)
        .replace(/[^\s\u0000]*\/[^\s\u0000]*/g, (word) => keep(word))
        .replace(/(?<![\w*])\*\*(?=[^\s*])([^\n]*?[^\s*])\*\*(?![\w*])/g, "$1")
        .replace(/(?<![\w*])\*(?=\w)([^*\n]*?\w)\*(?![\w*])/g, "$1")
        .replace(/\u0000(\d+)\u0000/g, (_, i: string) => restore(kept[Number(i)]!))
        .trimEnd();
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The repository the app was built for (`app-update.yml`, written by electron-builder): a fork's app updates from the fork. */
export function feedRepository(appUpdateYml: string): string | null {
  const field = (name: string) => new RegExp(`^${name}: ['"]?([\\w.-]+)['"]?\\s*$`, "m").exec(appUpdateYml)?.[1];
  const owner = field("owner");
  const repo = field("repo");
  return owner && repo ? `${owner}/${repo}` : null;
}

/**
 * Whether macOS will let the next version replace this one, from `codesign -d -r-`: the update must meet the requirement of the running
 * app. An ad hoc signature requires this very build (`cdhash`), so no other version ever qualifies.
 */
export function hasLastingSignature(requirement: string): boolean {
  const designated = /designated => (.+)/.exec(requirement)?.[1];
  return !!designated && !designated.includes("cdhash");
}

/**
 * `MAALEM_UPDATE_FEED`, for the update test: a server of this machine stands in for GitHub and the dialogs answer themselves.
 * Only in a build made for that test (`maalemUpdateTest` in its package.json), never in a released one.
 */
export function testFeed(value: string | undefined, testBuild: boolean): string | null {
  return testBuild && value && /^http:\/\/127\.0\.0\.1:\d+$/.test(value) ? value : null;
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
