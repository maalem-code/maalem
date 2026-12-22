import { afterEach, describe, expect, it } from "bun:test";
import { type ChildProcess, spawn } from "node:child_process";
import { DAEMON_STDIO, STDIN_CONTROL, stopDaemon } from "./daemon-process.js";

const children: ChildProcess[] = [];
/** A stand-in for the daemon: prints "up", then behaves as `body` says. Its signals are ignored, so only stdin can stop it cleanly. */
async function fake(body: string): Promise<ChildProcess> {
  const child = spawn(process.execPath, ["-e", `process.on("SIGINT", () => {}); process.on("SIGTERM", () => {}); setInterval(() => {}, 1000); ${body}; console.log("up");`, STDIN_CONTROL], { stdio: [DAEMON_STDIO[0], "pipe", "inherit"] });
  children.push(child);
  await new Promise<void>((r) => child.stdout!.once("data", () => r()));
  return child;
}
const onLine = (then: string) => `process.stdin.on("data", (d) => { if (String(d) === "shutdown\\n") { ${then} } })`;

afterEach(() => {
  for (const c of children.splice(0)) c.kill("SIGKILL");
});

describe("stopping the daemon", () => {
  it("asks over stdin and waits until the process is really gone", async () => {
    const child = await fake(onLine("setTimeout(() => process.exit(0), 200)"));
    expect(await stopDaemon(child, 5_000)).toBe("clean");
    expect(child.exitCode).toBe(0);
  });
  it("kills a daemon that does not stop in time", async () => {
    const child = await fake(onLine(""));
    expect(await stopDaemon(child, 200)).toBe("killed");
    expect(child.signalCode).toBe("SIGKILL");
  });
  it("reports a daemon that gave up on its own deadline as killed: its sessions may not be saved", async () => {
    expect(await stopDaemon(await fake(onLine("process.exit(1)")), 5_000)).toBe("killed");
  });
  it("returns at once when the daemon is already gone", async () => {
    const child = await fake("");
    child.kill("SIGKILL");
    await new Promise((r) => child.once("exit", r));
    expect(await stopDaemon(child, 5_000)).toBe("gone");
  });
  it("survives a broken pipe: the deadline settles it", async () => {
    const child = await fake("");
    const stop = stopDaemon(child, 200);
    child.stdin!.emit("error", new Error("EPIPE")); // throws when nobody listens
    expect(await stop).toBe("killed");
  });
  it("does not wait for a daemon that never started", async () => {
    const child = spawn("/nonexistent/bun", [], { stdio: [...DAEMON_STDIO] });
    child.once("error", () => {});
    expect(await stopDaemon(child, 5_000)).toBe("gone");
  });
  it("shares one stop between callers", async () => {
    const child = await fake(onLine("setTimeout(() => process.exit(0), 100)"));
    expect(await Promise.all([stopDaemon(child, 5_000), stopDaemon(child, 5_000)])).toEqual(["clean", "clean"]);
  });
});
