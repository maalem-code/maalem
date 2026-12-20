import type { Role, UserInfo } from "@maalem/protocol";
import { Repo } from "./shared.js";
import { hashToken } from "../hash.js";

/** Accounts (tokens are stored hashed). */
type UserRow = { id: string; name: string; email: string | null; role: Role; created_at: number; revoked_at: number | null; last_seen: number | null };

export class UserRepo extends Repo {
  listUsers(): UserInfo[] {
    return (this.db.query("SELECT * FROM users ORDER BY revoked_at IS NOT NULL, created_at").all() as UserRow[]).map((r) => this.userRow(r));
  }

  getUser(id: string): UserInfo | undefined {
    const r = this.db.query("SELECT * FROM users WHERE id = $id").get({ $id: id }) as UserRow | null;
    return r ? this.userRow(r) : undefined;
  }

  /** Active user owning this token, if any. */
  userByToken(token: string): UserInfo | undefined {
    const r = this.db.query("SELECT * FROM users WHERE token_hash = $h AND revoked_at IS NULL").get({ $h: hashToken(token) }) as UserRow | null;
    return r ? this.userRow(r) : undefined;
  }

  activeAdmins(): number {
    return (this.db.query("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND revoked_at IS NULL").get() as { n: number }).n;
  }

  activeUsers(): number {
    return (this.db.query("SELECT COUNT(*) AS n FROM users WHERE revoked_at IS NULL").get() as { n: number }).n;
  }

  insertUser(u: { id: string; name: string; email?: string; role: Role; token: string }): void {
    this.db
      .query("INSERT INTO users (id, name, email, role, token_hash, created_at) VALUES ($id, $name, $email, $role, $h, $at)")
      .run({ $id: u.id, $name: u.name, $email: u.email ?? null, $role: u.role, $h: hashToken(u.token), $at: Date.now() });
  }

  updateUser(id: string, patch: { name?: string; email?: string | null; role?: Role }): void {
    const sets: string[] = [];
    const p: Record<string, string | number | null> = { $id: id };
    if (patch.name !== undefined) (sets.push("name = $name"), (p.$name = patch.name));
    if (patch.email !== undefined) (sets.push("email = $email"), (p.$email = patch.email));
    if (patch.role !== undefined) (sets.push("role = $role"), (p.$role = patch.role));
    if (sets.length) this.db.query(`UPDATE users SET ${sets.join(", ")} WHERE id = $id AND revoked_at IS NULL`).run(p);
  }

  setUserToken(id: string, token: string): void {
    this.db.query("UPDATE users SET token_hash = $h WHERE id = $id AND revoked_at IS NULL").run({ $h: hashToken(token), $id: id });
  }

  /** Revoked users stay in the table (their name stays on what they did) but can never log in again. */
  revokeUser(id: string): void {
    this.db.query("UPDATE users SET revoked_at = $at, token_hash = $h WHERE id = $id AND revoked_at IS NULL").run({ $at: Date.now(), $h: `revoked:${id}`, $id: id });
  }

  touchUser(id: string): void {
    this.db.query("UPDATE users SET last_seen = $at WHERE id = $id").run({ $at: Date.now(), $id: id });
  }

  // ---------- users ----------
  private userRow(r: { id: string; name: string; email: string | null; role: Role; created_at: number; revoked_at: number | null; last_seen: number | null }): UserInfo {
    return { id: r.id, name: r.name, role: r.role, createdAt: r.created_at, revoked: r.revoked_at != null, online: false, ...(r.email ? { email: r.email } : {}), ...(r.last_seen != null ? { lastSeen: r.last_seen } : {}) };
  }
}
