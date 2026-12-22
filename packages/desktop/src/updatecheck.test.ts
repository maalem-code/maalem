import { describe, expect, it } from "bun:test";
import { compareVersions, feedRepository, hasLastingSignature, newestRelease, parseVersion, plainNotes, testFeed, updateMode } from "./updatecheck.js";

const v = (s: string) => parseVersion(s)!;
const rel = (tag: string, over: object = {}) => ({ tag_name: tag, html_url: `https://example.invalid/${tag}`, ...over });

describe("versions", () => {
  it("parses tags and rejects garbage", () => {
    expect(v("v1.2.3")).toEqual({ major: 1, minor: 2, patch: 3, pre: [] });
    expect(v("0.1.0-beta.2").pre).toEqual(["beta", "2"]);
    expect(parseVersion("latest")).toBeNull();
    expect(parseVersion("1.2")).toBeNull();
  });
  it("orders by semver precedence", () => {
    const order = ["0.1.0-alpha", "0.1.0-alpha.1", "0.1.0-alpha.beta", "0.1.0-beta", "0.1.0-beta.2", "0.1.0-beta.11", "0.1.0-rc.1", "0.1.0", "0.1.1", "0.2.0", "1.0.0"];
    for (let i = 1; i < order.length; i++) expect(compareVersions(v(order[i - 1]!), v(order[i]!))).toBeLessThan(0);
    expect(compareVersions(v("1.0.0"), v("v1.0.0"))).toBe(0);
  });
});

describe("newest release", () => {
  const releases = [rel("v0.1.0"), rel("v0.2.0-beta.1", { prerelease: true }), rel("v0.1.1"), rel("v0.3.0", { draft: true }), rel("nightly")];
  it("picks the newest published stable release newer than the current one", () => {
    expect(newestRelease(releases, "0.1.0", false)).toMatchObject({ version: "0.1.1", url: "https://example.invalid/v0.1.1" });
    expect(newestRelease(releases, "0.1.1", false)).toBeNull();
  });
  it("never offers drafts; pre-releases only when allowed", () => {
    expect(newestRelease(releases, "0.1.0", true)?.version).toBe("0.2.0-beta.1");
    expect(newestRelease([rel("v9.0.0", { draft: true })], "0.1.0", true)).toBeNull();
  });
  it("does not offer anything for an unreadable current version, and trims notes", () => {
    expect(newestRelease(releases, "dev", false)).toBeNull();
    expect(newestRelease([rel("v1.0.0", { body: "x".repeat(5000) })], "0.1.0", false)?.notes).toHaveLength(1500);
  });
  it("turns the release's markdown into plain text for the dialog", () => {
    const body = [
      "<!-- Release notes generated using configuration in .github/release.yml at main -->",
      "",
      "## What's Changed",
      "* Fix the *update* dialog by @alice in https://github.com/sntns/maalem/pull/12",
      "- **Bold**, `code` and [the docs](https://example.invalid/docs) by @bob",
      "",
      "",
      "",
      "**Full Changelog**: https://github.com/sntns/maalem/compare/v0.2.1...v0.2.2",
    ].join("\r\n");
    expect(newestRelease([rel("v1.0.0", { body })], "0.1.0", false)?.notes).toBe(
      [
        "What's Changed",
        "• Fix the update dialog by @alice in https://github.com/sntns/maalem/pull/12",
        "• Bold, code and the docs (https://example.invalid/docs) by @bob",
        "",
        "Full Changelog: https://github.com/sntns/maalem/compare/v0.2.1...v0.2.2",
      ].join("\n"),
    );
  });
  it("leaves alone what only looks like markdown", () => {
    for (const text of [
      "2 * 3 * 4, snake_case_name, a_b_c and https://x.invalid/a*b",
      "globs src/**/*.ts, test/** and https://x.invalid/a/**/b/**",
      "Fix __init__ and __main__.py for @user__name__",
      "match dir/* or (*.ts)",
      "globs *.ts,*.js and (*) and (*)",
    ])
      expect(plainNotes(text)).toBe(text);
    expect(plainNotes("Allow `*.ts` and `**/*.js` in **checks**")).toBe("Allow *.ts and **/*.js in checks");
    expect(plainNotes("* Ignore `<!--` in titles\n* and `-->` too")).toBe("• Ignore <!-- in titles\n• and --> too");
    expect(plainNotes("Rename `foo`/`bar`, `src`/index.ts and [x](https://a.invalid)/y")).toBe("Rename foo/bar, src/index.ts and x (https://a.invalid)/y");
    expect(plainNotes("[![img](a/b.png)](c/d)")).not.toContain("\u0000");
  });
});

it("ignores a tag that could lead a URL elsewhere", () => {
  expect(newestRelease([{ tag_name: "v9.9.9+/../../other", html_url: "x" }], "0.1.0", false)).toBeNull();
});

describe("what the installed app is", () => {
  it("reads the repository it was built for", () => {
    expect(feedRepository("owner: some-one\nrepo: my.fork\nprovider: github\nupdaterCacheDirName: '@x-updater'\n")).toBe("some-one/my.fork");
    expect(feedRepository("provider: github\n")).toBeNull();
    expect(feedRepository("owner: a/../b\nrepo: c\n")).toBeNull();
  });
  it("tells a lasting macOS signature from one tied to the build", () => {
    expect(hasLastingSignature('designated => identifier "org.maalem.app" and anchor apple generic and certificate leaf[subject.OU] = ABCDE12345')).toBe(true);
    expect(hasLastingSignature('# designated => cdhash H"02cea0f6"')).toBe(false);
    expect(hasLastingSignature("code object is not signed at all")).toBe(false);
  });
  it("takes a test feed on this machine and in a test build only", () => {
    expect(testFeed("http://127.0.0.1:4000", true)).toBe("http://127.0.0.1:4000");
    for (const v of [undefined, "", "https://example.invalid", "http://127.0.0.1:4000@example.invalid", "http://127.0.0.1.example.invalid:80"]) expect(testFeed(v, true)).toBeNull();
    expect(testFeed("http://127.0.0.1:4000", false)).toBeNull();
  });
});

describe("update mode", () => {
  const base = { packaged: true, appImage: false, signed: false };
  it("is off when running from sources", () => expect(updateMode({ ...base, packaged: false, platform: "win32" })).toBe("off"));
  it("installs by itself only where the format allows", () => {
    expect(updateMode({ ...base, platform: "win32" })).toBe("auto");
    expect(updateMode({ ...base, platform: "linux", appImage: true })).toBe("auto");
    expect(updateMode({ ...base, platform: "linux" })).toBe("notify");
    expect(updateMode({ ...base, platform: "darwin" })).toBe("notify");
    expect(updateMode({ ...base, platform: "darwin", signed: true })).toBe("auto");
  });
});
