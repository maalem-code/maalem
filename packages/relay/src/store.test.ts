import { afterAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { MongoStore } from "./mongo-store.js";
import { MemoryStore, type DaemonDoc, type PairingDoc, type RelayStore } from "./store.js";

/** The same behaviour is asked of every implementation. MongoDB runs when MAALEM_TEST_MONGO_URL points at a throwaway server. */
const mongoUrl = process.env.MAALEM_TEST_MONGO_URL;
const closers: (() => Promise<void>)[] = [];
const impls: [string, () => Promise<RelayStore>][] = [["memory", async () => new MemoryStore()]];
if (mongoUrl) impls.push(["mongodb", async () => { const s = await MongoStore.connect(mongoUrl, `maalem_relay_test_${randomUUID().slice(0, 8)}`); closers.push(() => s.close()); return s; }]);
afterAll(async () => { for (const c of closers) await c(); });

const pairing = (code: string, o: Partial<PairingDoc> = {}): PairingDoc => ({ code, secretHash: "h", daemonName: "laptop", createdAt: 1, expiresAt: 1000, status: "pending", ...o });
const daemon = (id: string, ownerId: string, o: Partial<DaemonDoc> = {}): DaemonDoc => ({ id, ownerId, name: id, tokenHash: `t-${id}`, createdAt: 1, sessions: [], ...o });

for (const [name, make] of impls) {
  describe(`RelayStore (${name})`, () => {
    test("a GitHub identity is one account, found again by its numeric id even after a rename", async () => {
      const s = await make();
      const a = await s.upsertGithubUser({ id: 42, login: "ana", name: "Ana", avatarUrl: "u" }, 5);
      const b = await s.upsertGithubUser({ id: 42, login: "ana-renamed" }, 9);
      expect(b.id).toBe(a.id);
      expect(b.login).toBe("ana-renamed");
      expect(b.name).toBe("Ana"); // not erased by a profile without a name
      expect(b.createdAt).toBe(5);
      const c = await s.upsertGithubUser({ id: 43, login: "bob" }, 6);
      expect(c.id).not.toBe(a.id);
      expect((await s.user(a.id))?.login).toBe("ana-renamed");
      expect(await s.user("nope")).toBeUndefined();
    });

    test("pairing: pending → approved by someone → consumed once", async () => {
      const s = await make();
      await s.createPairing(pairing("AAAA-1111"));
      expect(await s.consumePairing("AAAA-1111")).toBeUndefined(); // not approved yet
      expect(await s.approvePairing("AAAA-1111", "u1", 10)).toBe(true);
      expect(await s.approvePairing("AAAA-1111", "u2", 10)).toBe(false); // first approval wins
      expect((await s.pairing("AAAA-1111"))?.ownerId).toBe("u1");
      const taken = await s.consumePairing("AAAA-1111");
      expect(taken).toMatchObject({ ownerId: "u1", status: "consumed" });
      expect(await s.consumePairing("AAAA-1111")).toBeUndefined(); // a daemon is created from it only once
    });

    test("an expired or unknown pairing cannot be approved", async () => {
      const s = await make();
      await s.createPairing(pairing("OLD-0000", { expiresAt: 5 }));
      expect(await s.approvePairing("OLD-0000", "u1", 5)).toBe(false);
      expect(await s.approvePairing("NOPE", "u1", 1)).toBe(false);
    });

    test("daemons: found by token hash, listed per owner, updated, deleted only by their owner", async () => {
      const s = await make();
      await s.createDaemon(daemon("d1", "u1"));
      await s.createDaemon(daemon("d2", "u1"));
      await s.createDaemon(daemon("d3", "u2"));
      expect((await s.daemonByTokenHash("t-d2"))?.id).toBe("d2");
      expect(await s.daemonByTokenHash("t-none")).toBeUndefined();
      expect((await s.daemonsOf("u1")).map((d) => d.id).sort()).toEqual(["d1", "d2"]);
      await s.updateDaemon("d1", { lastSeen: 77, sessions: [{ id: "s", title: "T", state: "idle", agent: "a" }], name: "renamed" });
      expect(await s.daemon("d1")).toMatchObject({ lastSeen: 77, name: "renamed", sessions: [{ id: "s", title: "T" }] });
      expect(await s.deleteDaemon("d1", "u2")).toBe(false);
      expect(await s.daemon("d1")).toBeDefined();
      expect(await s.deleteDaemon("d1", "u1")).toBe(true);
      expect(await s.daemon("d1")).toBeUndefined();
      expect((await s.daemonsOf("u2")).map((d) => d.id)).toEqual(["d3"]);
    });
  });
}
