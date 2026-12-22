import { describe, expect, it } from "bun:test";
import { releaseProblems, releaseVersion, signingFor } from "./release.js";

const mac = { CSC_LINK: "c", CSC_KEY_PASSWORD: "p", APPLE_API_KEY: "k", APPLE_API_KEY_ID: "i", APPLE_API_ISSUER: "u" };
const win = { WIN_CSC_LINK: "w", WIN_CSC_KEY_PASSWORD: "q" };

describe("signing", () => {
  it("signs with every secret, and shows each platform only its own", () => {
    expect(signingFor("darwin", { ...mac, ...win })).toMatchObject({ signed: true, args: ["-c.forceCodeSigning=true"], secrets: { ...mac, WIN_CSC_LINK: undefined } });
    expect(signingFor("win32", { ...mac, ...win })).toMatchObject({ signed: true, secrets: { ...win, CSC_LINK: undefined } });
  });
  it("builds without secrets, which GitHub hands to a fork as empty strings", () => {
    const empty = Object.fromEntries(Object.keys({ ...mac, ...win }).map((k) => [k, ""]));
    expect(signingFor("darwin", empty)).toMatchObject({ signed: false, args: ["-c.mac.identity=-"], secrets: { CSC_LINK: undefined } });
    expect(signingFor("win32", { ...empty, ...mac })).toMatchObject({ signed: false, args: [], secrets: { CSC_LINK: undefined } });
    expect(signingFor("linux", { ...mac, ...win })).toMatchObject({ signed: false, args: [] });
  });
  it("refuses a half configured platform, naming what is missing", () => {
    expect(() => signingFor("darwin", { ...mac, APPLE_API_ISSUER: "" })).toThrow("missing: APPLE_API_ISSUER");
    expect(() => signingFor("win32", { WIN_CSC_LINK: "w" })).toThrow("missing: WIN_CSC_KEY_PASSWORD");
  });
});

describe("release version", () => {
  it("takes a plain tag newer than every published one", () => {
    expect(releaseVersion("v0.3.0", ["v0.2.2", "v0.3.0", "relay-v9.0.0"])).toBe("0.3.0");
  });
  it("refuses other tags and versions nobody would be offered", () => {
    for (const tag of ["v0.3.0-beta.1", "0.3.0", "v1", "main"]) expect(() => releaseVersion(tag, [])).toThrow("not a release tag");
    expect(() => releaseVersion("v0.2.1", ["v0.1.0", "v0.2.2"])).toThrow("not newer than v0.2.2");
  });
});

describe("release files", () => {
  const V = "0.3.0";
  const all = ["win-x64.exe", "win-x64.zip", "mac-arm64.zip", "mac-x64.zip", "mac-arm64.dmg", "mac-x64.dmg", "linux-x86_64.AppImage", "linux-amd64.deb"].map((s) => `Maalem-${V}-${s}`);
  const blockmaps = ["win-x64.exe", "mac-arm64.zip", "mac-x64.zip"].map((s) => `Maalem-${V}-${s}.blockmap`);
  const files = () => Object.fromEntries([...all, ...blockmaps].map((n, i) => [n, { size: i + 1, sha512: `hash${i}==` }]));
  const manifest = (match: RegExp) => `version: ${V}\nfiles:\n${all.flatMap((n, i) => (match.test(n) ? [`  - url: ${n}\n    sha512: hash${i}==\n    size: ${i + 1}\n`] : [])).join("")}path: x\n`;
  const manifests = (): Record<string, string> => ({ "latest.yml": manifest(/exe$/), "latest-mac.yml": manifest(/mac/), "latest-linux.yml": manifest(/linux/) });

  it("accepts a complete release", () => expect(releaseProblems(V, manifests(), files())).toEqual([]));
  it("notices a missing manifest, file or architecture", () => {
    const m = manifests();
    delete m["latest.yml"];
    m["latest-mac.yml"] = manifest(/mac-x64/);
    const f = files();
    delete f[`Maalem-${V}-linux-amd64.deb`];
    delete f[`Maalem-${V}-mac-x64.zip.blockmap`];
    expect(releaseProblems(V, m, f)).toEqual([
      "latest.yml is missing",
      `latest-mac.yml does not offer Maalem-${V}-mac-arm64.zip`,
      `latest-linux.yml offers Maalem-${V}-linux-amd64.deb, which is not there`,
      `Maalem-${V}-linux-amd64.deb is missing`,
      `Maalem-${V}-mac-x64.zip.blockmap is missing`,
    ]);
  });
  it("notices a file changed after its manifest, and another version", () => {
    const f = files();
    f[`Maalem-${V}-win-x64.exe`]!.sha512 = "other";
    const m = manifests();
    m["latest-linux.yml"] = m["latest-linux.yml"]!.replace(`version: ${V}`, "version: 0.2.9");
    expect(releaseProblems(V, m, f)).toEqual([`Maalem-${V}-win-x64.exe is not the file latest.yml describes`, `latest-linux.yml announces 0.2.9, not ${V}`]);
  });
});
