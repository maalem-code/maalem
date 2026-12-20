import { describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { LoginLimiter, Team, can, newToken, parseCookies, sessionCookie, tokenOf } from "./auth.js";
import { MIGRATIONS, Store, hashToken } from "./store.js";
import { Database } from "bun:sqlite";

const fresh = () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "maalem-auth-"));
  const store = new Store(dir);
  return { dir, store, team: new Team(store, dir) };
};

describe("tokens and cookies", () => {
  test("tokens are long, unique and hashed with SHA-256", () => {
    const a = newToken();
    expect(a.startsWith("mlm_")).toBe(true);
    expect(a.length).toBeGreaterThan(40);
    expect(a).not.toBe(newToken());
    expect(hashToken(a)).toMatch(/^[0-9a-f]{64}$/);
  });
  test("Bearer wins over the cookie; cookies parse; cookie flags", () => {
    expect(tokenOf({ headers: { authorization: "Bearer abc", cookie: "maalem_token_1=zzz" } } as any, 1)).toBe("abc");
    expect(tokenOf({ headers: { cookie: "a=1; maalem_token_1=zzz; b=2" } } as any, 1)).toBe("zzz");
    // another daemon on the same host (other port) must not be read nor overwritten
    expect(tokenOf({ headers: { cookie: "maalem_token_2=other" } } as any, 1)).toBeUndefined();
    expect(sessionCookie("t", false, 1)).toStartWith("maalem_token_1=");
    expect(sessionCookie("t", false, 2)).toStartWith("maalem_token_2=");
    expect(tokenOf({ headers: {} } as any, 1)).toBeUndefined();
    expect(parseCookies("x=1; y=a=b")).toEqual({ x: "1", y: "a=b" });
    const c = sessionCookie("t", false, 1);
    expect(c).toContain("HttpOnly");
    expect(c).toContain("SameSite=Strict");
    expect(c).not.toContain("Secure");
    expect(sessionCookie("t", true, 1)).toContain("Secure");
    expect(sessionCookie(null, false, 1)).toContain("Max-Age=0");
  });
});

describe("login limiter", () => {
  test("blocks after 10 failures in the window, per address, and recovers", () => {
    let now = 0;
    const l = new LoginLimiter(10, 1000, () => now);
    for (let i = 0; i < 10; i++) l.fail("a");
    expect(l.blocked("a")).toBe(true);
    expect(l.blocked("b")).toBe(false);
    now = 1001;
    expect(l.blocked("a")).toBe(false);
  });
});

describe("team", () => {
  test("first start creates one admin and a 0600 token file; second start creates nothing", () => {
    const { dir, store, team } = fresh();
    const token = team.bootstrap("lionel")!;
    expect(token).toBeTruthy();
    const file = path.join(dir, "owner.token");
    expect(readFileSync(file, "utf8").trim()).toBe(token);
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(store.users.userByToken(token)).toMatchObject({ name: "lionel", role: "admin" });
    expect(team.bootstrap("other")).toBeUndefined();
    expect(store.users.listUsers()).toHaveLength(1);
  });
  test("the database never holds a clear token", () => {
    const { dir, store, team } = fresh();
    const token = team.bootstrap("o")!;
    const raw = (store as any).db.query("SELECT token_hash FROM users").all() as { token_hash: string }[];
    expect(raw.every((r) => r.token_hash !== token && !r.token_hash.includes(token))).toBe(true);
    void dir;
  });
  test("only admins manage the team; names are unique (case-insensitive) among active users", () => {
    const { store, team } = fresh();
    team.bootstrap("admin");
    const admin = store.users.listUsers()[0]!;
    const { user: bob, token } = team.create(admin, { name: "Bob", role: "member", email: "bob@x.io" });
    expect(store.users.userByToken(token)).toMatchObject({ id: bob.id, email: "bob@x.io", role: "member" });
    expect(() => team.create(bob, { name: "Eve", role: "member" })).toThrow("only an admin");
    expect(() => team.create(admin, { name: "bob", role: "member" })).toThrow("already taken");
    expect(() => team.revoke(bob, admin.id)).toThrow("only an admin");
    expect(() => team.update(bob, bob.id, { role: "admin" })).toThrow("only an admin");
  });
  test("the last admin cannot be demoted or revoked", () => {
    const { store, team } = fresh();
    team.bootstrap("admin");
    const admin = store.users.listUsers()[0]!;
    expect(() => team.revoke(admin, admin.id)).toThrow("at least one admin");
    expect(() => team.update(admin, admin.id, { role: "member" })).toThrow("at least one admin");
    const { user: second } = team.create(admin, { name: "two", role: "admin" });
    team.update(admin, second.id, { role: "member" }); // fine: another admin remains
    expect(store.users.getUser(second.id)!.role).toBe("member");
  });
  test("rotate invalidates the old token; revoke kills the account but keeps the name on its work; the name can be reused", () => {
    const { store, team } = fresh();
    team.bootstrap("admin");
    const admin = store.users.listUsers()[0]!;
    const { user, token } = team.create(admin, { name: "Carol", role: "member" });
    const next = team.rotate(user, user.id); // one may rotate one's own token
    expect(store.users.userByToken(token)).toBeUndefined();
    expect(store.users.userByToken(next)?.id).toBe(user.id);
    const other = team.create(admin, { name: "Dan", role: "member" }).user;
    expect(() => team.rotate(user, other.id)).toThrow("only an admin");
    team.revoke(admin, user.id);
    expect(store.users.userByToken(next)).toBeUndefined();
    expect(store.users.getUser(user.id)).toMatchObject({ name: "Carol", revoked: true });
    team.create(admin, { name: "carol", role: "member" }); // name free again
    expect(() => team.rotate(admin, user.id)).toThrow("unknown user");
  });
  test("owner.token disappears once its token stops working", () => {
    const { dir, store, team } = fresh();
    team.bootstrap("admin");
    const admin = store.users.listUsers()[0]!;
    expect(existsSync(path.join(dir, "owner.token"))).toBe(true);
    team.rotate(admin, admin.id);
    expect(existsSync(path.join(dir, "owner.token"))).toBe(false);
  });
});

describe("permissions", () => {
  const admin = { id: "a", role: "admin" } as any;
  const m1 = { id: "m1", role: "member" } as any;
  test("session removal and comment deletion belong to their author or an admin; legacy rows stay open", () => {
    expect(can.removeSession(m1, "m1")).toBe(true);
    expect(can.removeSession(m1, "m2")).toBe(false);
    expect(can.removeSession(admin, "m2")).toBe(true);
    expect(can.removeSession(m1, undefined)).toBe(true);
    expect(can.deleteComment(m1, "m2")).toBe(false);
    expect(can.deleteComment(m1, undefined)).toBe(true);
    expect(can.manageRepos(m1)).toBe(false);
    expect(can.manageTeam(admin)).toBe(true);
  });
});

describe("migration v6", () => {
  test("a v5 database upgrades: its sessions and comments simply have no author", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "maalem-v6-"));
    const old = new Database(path.join(dir, "maalem.db"), { create: true });
    old.exec("PRAGMA foreign_keys = ON;");
    old.exec(MIGRATIONS[0] as string);
    old.exec(MIGRATIONS[1] as string);
    old.exec("PRAGMA user_version = 2"); // v3 is a function: let the store play v3..v6 on top
    old.query("INSERT INTO sessions (id, repo_root, worktree_dir, branch, base, title, state, created_at, updated_at) VALUES ('s1','/r','/wt/s1','b','base','t','suspended',1,1)").run();
    old.query("INSERT INTO comments (id, session_id, path, side, line, line_text, text, status, created_at) VALUES ('c1','s1','a.ts','new',1,'x','hm','open',1)").run();
    old.close();
    const store = new Store(dir);
    expect(store.sessions.listSessions()[0]).toMatchObject({ id: "s1", created_by: null });
    expect(store.comments.listComments("s1")[0]!.author).toBeUndefined();
    expect(store.users.listUsers()).toEqual([]);
    store.close();
  });
});

describe("delivery and task permissions", () => {
  const admin = { id: "a", name: "A", role: "admin" } as never;
  const member = { id: "m", name: "M", role: "member" } as never;
  test("only an admin merges, deletes or reorders tasks", () => {
    expect(can.merge(admin)).toBe(true);
    expect(can.merge(member)).toBe(false);
    expect(can.manageTasks(member)).toBe(false);
  });
  test("a member delivers only the work of a session they started", () => {
    expect(can.deliver(member, "m")).toBe(true);
    expect(can.deliver(member, "someone")).toBe(false);
    expect(can.deliver(admin, "someone")).toBe(true);
  });
  test("a proposal between sessions is decided by an admin or one of the two starters", () => {
    expect(can.decideHandoff(member, ["x", "m"])).toBe(true);
    expect(can.decideHandoff(member, ["x", "y"])).toBe(false);
    expect(can.decideHandoff(admin, ["x", "y"])).toBe(true);
  });
});
