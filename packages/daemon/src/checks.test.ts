import { describe, expect, it } from "bun:test";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCommand } from "./checks.js";

const dir = () => mkdtempSync(path.join(os.tmpdir(), "maalem-check-"));

describe("runCommand", () => {
  it("passes on exit 0 and keeps the output", async () => {
    const r = await runCommand(dir(), "echo hello");
    expect(r).toMatchObject({ status: "passed", exitCode: 0 });
    expect(r.output).toContain("hello");
  });
  it("fails with the exit code, stderr included", async () => {
    const r = await runCommand(dir(), "echo oops 1>&2; exit 3");
    expect(r).toMatchObject({ status: "failed", exitCode: 3 });
    expect(r.output).toContain("oops");
  });
  it("runs in the given folder", async () => {
    const d = dir();
    expect((await runCommand(d, "pwd")).output.trim().endsWith(path.basename(d))).toBe(true);
  });
  it("kills what runs too long, children included", async () => {
    const t = Date.now();
    const r = await runCommand(dir(), "sleep 30 & sleep 30", { timeoutMs: 300 });
    expect(r.status).toBe("timeout");
    expect(Date.now() - t).toBeLessThan(5000);
  });
  it("does not hand the daemon's credentials to the command", async () => {
    process.env.GITLAB_TOKEN = "secret-token";
    process.env.MAALEM_OWNER = "someone";
    const r = await runCommand(dir(), "env");
    delete process.env.GITLAB_TOKEN;
    expect(r.output).not.toContain("secret-token");
    expect(r.output).not.toContain("MAALEM_OWNER");
  });
  it("keeps only the tail of a very chatty command", async () => {
    const r = await runCommand(dir(), "yes line | head -c 200000");
    expect(r.status).toBe("passed");
    expect(r.output.length).toBeLessThanOrEqual(8000);
  });
});
