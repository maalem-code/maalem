import { randomBytes, randomUUID } from "node:crypto";
import { chmodSync, existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import type http from "node:http";
import path from "node:path";
import { isAdminRole, type Role, type UserInfo } from "@maalem/protocol";
import type { Store } from "./store.js";

/** Cookies are scoped by host, not port: two daemons on 127.0.0.1 would overwrite each other's sign-in, so the name carries the port. */
export const cookieName = (port: number | string) => `maalem_token_${port}`;

export const newToken = () => `mlm_${randomBytes(32).toString("base64url")}`;

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

/** `Authorization: Bearer` (scripts, CLI) wins over the browser cookie. */
export function tokenOf(req: http.IncomingMessage, port: number | string): string | undefined {
  const auth = req.headers.authorization;
  if (auth?.startsWith("Bearer ")) return auth.slice(7).trim();
  return parseCookies(req.headers.cookie)[cookieName(port)] || undefined;
}

export function sessionCookie(token: string | null, secure: boolean, port: number | string): string {
  const COOKIE = cookieName(port);
  const attrs = ["Path=/", "HttpOnly", "SameSite=Strict", secure ? "Secure" : ""].filter(Boolean);
  return token ? `${COOKIE}=${token}; ${attrs.join("; ")}; Max-Age=31536000` : `${COOKIE}=; ${attrs.join("; ")}; Max-Age=0`;
}

/** Failed logins per client address: 10 in 5 minutes, then a lockout until the window passes. */
export class LoginLimiter {
  private fails = new Map<string, number[]>();
  constructor(private max = 10, private windowMs = 5 * 60_000, private now = () => Date.now()) {}
  blocked(key: string): boolean {
    return this.recent(key).length >= this.max;
  }
  fail(key: string): void {
    this.fails.set(key, [...this.recent(key), this.now()]);
  }
  private recent(key: string): number[] {
    const t = this.now() - this.windowMs;
    const r = (this.fails.get(key) ?? []).filter((x) => x > t);
    if (r.length) this.fails.set(key, r);
    else this.fails.delete(key);
    return r;
  }
}

export const can = {
  manageTeam: (u: UserInfo) => isAdminRole(u.role),
  manageRepos: (u: UserInfo) => isAdminRole(u.role),
  /** Removing a session destroys its worktrees: its starter or an admin. */
  removeSession: (u: UserInfo, createdBy?: string) => isAdminRole(u.role) || !createdBy || createdBy === u.id,
  deleteComment: (u: UserInfo, author?: string) => isAdminRole(u.role) || !author || author === u.id,
  /** Commit, push and open a PR for a session's work: the person who started it or an admin. */
  deliver: (u: UserInfo, createdBy?: string) => isAdminRole(u.role) || !createdBy || createdBy === u.id,
  /** Merging into the source repository, deleting or reordering tasks: admins (as for the forge extensions). */
  merge: (u: UserInfo) => isAdminRole(u.role),
  manageTasks: (u: UserInfo) => isAdminRole(u.role),
  /** Deciding a proposal between two sessions: an admin, or whoever started one of the two sessions. */
  decideHandoff: (u: UserInfo, starters: (string | undefined)[]) => isAdminRole(u.role) || starters.some((id) => !id || id === u.id),
};

/** User management with the invariants that keep the team from locking itself out. */
export class Team {
  constructor(private store: Store, private dataDir: string) {}

  private tokenFile = () => path.join(this.dataDir, "owner.token");

  /**
   * First start: create an admin and hand its token over through a 0600 file (not through a log line that could end up in a CI or journal).
   * Returns the token only when it has just been created.
   */
  bootstrap(ownerName: string): string | undefined {
    if (this.store.users.activeUsers() > 0) return undefined;
    const token = newToken();
    this.store.users.insertUser({ id: randomUUID().slice(0, 8), name: ownerName, role: "admin", token });
    writeFileSync(this.tokenFile(), `${token}\n`, { mode: 0o600 });
    chmodSync(this.tokenFile(), 0o600);
    return token;
  }

  create(actor: UserInfo, o: { name: string; email?: string; role: Role }): { user: UserInfo; token: string } {
    if (!can.manageTeam(actor)) throw new Error("only an admin can manage the team");
    this.assertNameFree(o.name);
    const token = newToken();
    const id = randomUUID().slice(0, 8);
    this.store.users.insertUser({ id, name: o.name, ...(o.email ? { email: o.email } : {}), role: o.role, token });
    return { user: this.store.users.getUser(id)!, token };
  }

  update(actor: UserInfo, id: string, patch: { name?: string; email?: string | null; role?: Role }): void {
    if (!can.manageTeam(actor)) throw new Error("only an admin can manage the team");
    const u = this.active(id);
    if (patch.name && patch.name.toLowerCase() !== u.name.toLowerCase()) this.assertNameFree(patch.name);
    if (patch.role === "member" && isAdminRole(u.role) && this.store.users.activeAdmins() <= 1) throw new Error("there must be at least one admin");
    this.store.users.updateUser(id, patch);
  }

  rotate(actor: UserInfo, id: string): string {
    if (!can.manageTeam(actor) && actor.id !== id) throw new Error("only an admin can rotate someone else's token");
    this.active(id);
    const token = newToken();
    this.store.users.setUserToken(id, token);
    this.dropStaleTokenFile();
    return token;
  }

  revoke(actor: UserInfo, id: string): void {
    if (!can.manageTeam(actor)) throw new Error("only an admin can manage the team");
    const u = this.active(id);
    if (isAdminRole(u.role) && this.store.users.activeAdmins() <= 1) throw new Error("there must be at least one admin");
    this.store.users.revokeUser(id);
    this.dropStaleTokenFile();
  }

  private active(id: string): UserInfo {
    const u = this.store.users.getUser(id);
    if (!u || u.revoked) throw new Error("unknown user");
    return u;
  }
  private assertNameFree(name: string) {
    if (this.store.users.listUsers().some((u) => !u.revoked && u.name.toLowerCase() === name.toLowerCase())) throw new Error(`the name "${name}" is already taken`);
  }
  /** The bootstrap file must not outlive the token it holds. */
  private dropStaleTokenFile() {
    const f = this.tokenFile();
    if (existsSync(f) && !this.store.users.userByToken(readFileSync(f, "utf8").trim())) unlinkSync(f);
  }
}
