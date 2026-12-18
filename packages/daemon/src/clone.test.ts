import { describe, expect, test } from "bun:test";
import { cloneName, cloneRepo, cloneUrlOk } from "./clone.js";

describe("clone", () => {
  test("accepts https, ssh and scp-style git URLs", () => {
    for (const u of ["https://github.com/acme/app.git", "http://host:8080/a/b", "ssh://git@host/acme/app.git", "git@github.com:acme/app.git", "git://host/a/b.git"]) expect(cloneUrlOk(u)).toBe(true);
  });
  test("refuses local paths, file:, helpers, options and whitespace", () => {
    for (const u of ["/etc", "../x", "file:///tmp/r", "ext::sh -c id", "--upload-pack=x", "-oProxyCommand=x", "https://a/b c", "https://", "https://github.com", "foo", "ftp://h/r"]) expect(cloneUrlOk(u)).toBe(false);
  });
  test("names the folder after the repository", () => {
    expect(cloneName("https://github.com/acme/app.git")).toBe("app");
    expect(cloneName("git@github.com:acme/my-app.git")).toBe("my-app");
    expect(cloneName("https://host/a/b/")).toBe("b");
    expect(cloneName("https://host/%2e%2e")).not.toContain("/");
  });
  test("a bad URL is refused before git runs", async () => {
    await expect(cloneRepo("/nonexistent-maalem", "file:///tmp/x")).rejects.toThrow("git URL");
  });
});
