import { describe, expect, it } from "bun:test";
import { compareVersions, newestRelease, parseVersion, updateMode } from "./updatecheck.js";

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
