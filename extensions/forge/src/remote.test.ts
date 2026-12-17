import { describe, expect, it } from "bun:test";
import { parseRemote } from "./remote.js";

describe("remote urls", () => {
  it("parses scp-like, ssh and https forms", () => {
    expect(parseRemote("git@gitlab.com:group/sub/proj.git")).toEqual({ host: "gitlab.com", path: "group/sub/proj" });
    expect(parseRemote("ssh://git@git.example.org:2222/group/proj.git")).toEqual({ host: "git.example.org", path: "group/proj" });
    expect(parseRemote("https://user:tok@GitLab.com/group/proj/")).toEqual({ host: "gitlab.com", path: "group/proj" });
    expect(parseRemote("https://github.com/o/r.git\n")).toEqual({ host: "github.com", path: "o/r" });
  });
  it("rejects what is not a remote", () => {
    expect(parseRemote("")).toBeNull();
    expect(parseRemote("/local/path/repo")).toBeNull();
  });
});
