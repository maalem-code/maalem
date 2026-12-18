import { describe, expect, test } from "bun:test";
import { buildPolicy, bwrapArgs, confine, defaultDenyRead, detectEngine, seatbeltProfile } from "./confine.js";

const policy = { writable: ["/w/app", "/home/u/.claude.json*"], denyRead: ["/home/u/.ssh", "/data"] };

describe("confinement", () => {
  test("detects the engine of the platform, and none on Windows", () => {
    expect(detectEngine("darwin", () => true)).toBe("seatbelt");
    expect(detectEngine("darwin", () => false)).toBe("none");
    expect(detectEngine("linux", () => true, () => true)).toBe("bwrap");
    expect(detectEngine("linux", () => true, () => false)).toBe("none");
    expect(detectEngine("win32", () => true, () => true)).toBe("none");
  });
  test("the seatbelt profile denies writes first, then allows the worktrees, and hides the secrets", () => {
    const prof = seatbeltProfile(policy);
    expect(prof.indexOf("(deny file-write*)")).toBeLessThan(prof.indexOf('(allow file-write* (subpath "/w/app"))'));
    expect(prof).toContain('(deny file-read* (subpath "/home/u/.ssh"))');
    expect(prof).toContain('(regex #"^\\/home\\/u\\/\\.claude\\.json")'); // a trailing * covers files starting with the name
    expect(prof.lastIndexOf('(allow file-read* (subpath "/w/app"))')).toBeGreaterThan(prof.indexOf("(deny file-read*"));
  });
  test("a path that could break out of the profile is refused", () => {
    expect(() => seatbeltProfile({ writable: ['/w/a"b'], denyRead: [] })).toThrow("unsafe path");
    expect(() => seatbeltProfile({ writable: [], denyRead: ["/a\n(allow default)"] })).toThrow("unsafe path");
  });
  test("confine wraps the command and keeps the agent's own arguments last", () => {
    const l = confine({ command: "node", args: ["adapter.js"], env: { A: "1" } }, policy, "seatbelt");
    expect(l.command).toBe("/usr/bin/sandbox-exec");
    expect(l.args.slice(-2)).toEqual(["node", "adapter.js"]);
    expect(l.env).toEqual({ A: "1" });
    const b = confine({ command: "node", args: ["adapter.js"] }, policy, "bwrap");
    expect(b.command).toBe("bwrap");
    expect(b.args.slice(-3)).toEqual(["--", "node", "adapter.js"]);
    expect(() => confine({ command: "node", args: [] }, policy, "none")).toThrow("no confinement engine");
  });
  test("bubblewrap hides folders with an empty one and files with /dev/null, then binds the worktrees", () => {
    const a = bwrapArgs({ writable: ["/w/app"], denyRead: ["/home/u/.ssh", "/home/u/.npmrc", "/missing"] }, (x) => (x === "/home/u/.ssh" || x === "/w/app" ? "dir" : x === "/home/u/.npmrc" ? "file" : undefined));
    const s = a.join(" ");
    expect(s).toContain("--tmpfs /home/u/.ssh");
    expect(s).toContain("--ro-bind /dev/null /home/u/.npmrc");
    expect(s).not.toContain("/missing");
    expect(s.indexOf("--tmpfs")).toBeLessThan(s.indexOf("--bind /w/app /w/app"));
  });
  test("the default policy hides secrets, Maalem's data and the other sessions' worktrees, and the agent keeps its own folders", () => {
    const deny = defaultDenyRead("/home/u", "/data", ["/repos/.maalem-worktrees"]);
    for (const x of ["/home/u/.ssh", "/home/u/.aws", "/data", "/repos/.maalem-worktrees"]) expect(deny).toContain(x);
    const p = buildPolicy({ cwd: "/nonexistent/w", dirs: ["/nonexistent/w"], gitDirs: [], home: "/home/u", dataDir: "/data", worktreeParents: ["/repos/.maalem-worktrees"], provider: ["~/.claude", "~/.claude.json*"] });
    expect(p.writable).toContain("/home/u/.claude");
    expect(p.writable).toContain("/home/u/.claude.json*");
    expect(p.writable.some((x) => x.endsWith("/nonexistent/w"))).toBe(true);
  });
});
