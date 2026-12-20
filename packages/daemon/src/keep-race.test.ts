import { describe, expect, test } from "bun:test";
import type { UserInfo } from "@maalem/protocol";
import { keepRace } from "./keep-race.js";

const me = { id: "u1", name: "Ana", role: "member" } as UserInfo;
class S {
  notes: unknown[] = [];
  ended = false;
  constructor(public id: string, public raceId: string | undefined, public createdBy: string | undefined = "u1", public agentId = "a", public title = id) {}
  note(_k: "race_kept", d: unknown) { this.notes.push(d); }
  endRace() { this.ended = true; }
}
const run = (all: S[], winner: S, canRemove = (_m: UserInfo, by: string | undefined) => by === "u1", discarded: string[] = []) =>
  keepRace(winner, me, { sessions: () => all, canRemove, discard: async (o) => void discarded.push(o.id) });

describe("keepRace", () => {
  test("refuses a session that is not in a race", async () => {
    const s = new S("a", undefined);
    await expect(run([s], s)).rejects.toThrow("not part of a race");
  });
  test("keeps the winner, removes the others of the same race only, and records the choice first", async () => {
    const [a, b, c, other] = [new S("a", "r"), new S("b", "r", "u1", "x", "Bee"), new S("c", "r"), new S("d", "r2")];
    const gone: string[] = [];
    const losers = await run([a, b, c, other], a, undefined, gone);
    expect(losers.map((l) => l.id)).toEqual(["b", "c"]);
    expect(gone).toEqual(["b", "c"]);
    expect(a.ended).toBe(true);
    expect(a.notes).toEqual([{ by: "u1", discarded: [{ id: "b", agent: "x", title: "Bee" }, { id: "c", agent: "a", title: "c" }] }]);
    expect(other.ended).toBe(false);
  });
  test("nobody is removed when one of them cannot be removed by this person", async () => {
    const [a, b, c] = [new S("a", "r"), new S("b", "r"), new S("c", "r", "someone-else")];
    const gone: string[] = [];
    await expect(run([a, b, c], a, undefined, gone)).rejects.toThrow("can remove it");
    expect(gone).toEqual([]);
    expect(a.notes).toEqual([]);
    expect(a.ended).toBe(false);
  });
  test("a race of one just ends", async () => {
    const a = new S("a", "r");
    expect(await run([a], a)).toEqual([]);
    expect(a.ended).toBe(true);
  });
});
