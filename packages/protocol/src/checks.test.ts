import { describe, expect, test } from "bun:test";
import { type CheckDef, checksGate, foldChecks } from "./checks.js";

let seq = 0;
const ev = (kind: string, data: unknown) => ({ seq: ++seq, ts: seq * 10, kind, data });
const start = (runId: string, checkId = "c1", mount = "app") => ev("check_started", { runId, checkId, name: checkId, command: "x", mount, by: "u" });
const finish = (runId: string, status: string, extra = {}) => ev("check_finished", { runId, status, exitCode: status === "passed" ? 0 : 1, durationMs: 5, output: "out", ...extra });
const defs: CheckDef[] = [{ id: "c1", workspaceId: "w", name: "tests", command: "x", createdAt: 1 }, { id: "c2", workspaceId: "w", name: "lint", command: "y", createdAt: 1 }];

describe("foldChecks", () => {
  test("a run is running until it finishes", () => {
    seq = 0;
    expect(foldChecks([start("r1")])[0]!.status).toBe("running");
    expect(foldChecks([start("r1"), finish("r1", "passed")])[0]).toMatchObject({ status: "passed", exitCode: 0, output: "out", mount: "app" });
  });
  test("only the latest run per check and mount is kept", () => {
    seq = 0;
    const r = foldChecks([start("r1"), finish("r1", "failed"), start("r2"), finish("r2", "passed"), start("r3", "c1", "other"), finish("r3", "failed")]);
    expect(r.map((x) => [x.runId, x.status])).toEqual([["r2", "passed"], ["r3", "failed"]]);
  });
  test("a turn ending after the start makes the result stale", () => {
    seq = 0;
    const r = foldChecks([start("r1"), finish("r1", "passed"), ev("turn_end", {})]);
    expect(r[0]!.stale).toBe(true);
    seq = 0;
    expect(foldChecks([ev("turn_end", {}), start("r1"), finish("r1", "passed")])[0]!.stale).toBe(false);
  });
  test("a finish for an unknown run is ignored", () => {
    seq = 0;
    expect(foldChecks([finish("ghost", "passed")])).toEqual([]);
  });
});

describe("checksGate", () => {
  test("green only when every check ran, passed and is fresh", () => {
    seq = 0;
    const ok = foldChecks([start("r1", "c1"), finish("r1", "passed"), start("r2", "c2"), finish("r2", "passed")]);
    expect(checksGate(defs, ok, "app").ok).toBe(true);
  });
  test("missing, failing, running and stale are told apart", () => {
    seq = 0;
    const res = foldChecks([start("r1", "c1"), finish("r1", "failed"), start("r2", "c2")]);
    const g = checksGate(defs, res, "app");
    expect(g).toMatchObject({ ok: false, failing: ["tests"], running: ["lint"], missing: [] });
    expect(checksGate(defs, [], "app").missing).toEqual(["tests", "lint"]);
    seq = 0;
    const stale = foldChecks([start("r1", "c1"), finish("r1", "passed"), start("r2", "c2"), finish("r2", "passed"), ev("turn_end", {})]);
    expect(checksGate(defs, stale, "app").stale).toEqual(["tests", "lint"]);
  });
  test("no check defined: the gate is open", () => {
    expect(checksGate([], [], "app").ok).toBe(true);
  });
});
