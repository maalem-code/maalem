import type { WorkspaceBrief } from "@maalem/protocol";

export interface UserDoc {
  id: string;
  githubId: number;
  login: string;
  name?: string;
  avatarUrl?: string;
  createdAt: number;
}

export interface DaemonDoc {
  id: string;
  ownerId: string;
  name: string;
  /** SHA-256 of the daemon token: the token itself is only ever in the daemon's hands. */
  tokenHash: string;
  createdAt: number;
  lastSeen?: number;
  workspaces: WorkspaceBrief[];
}

export interface PairingDoc {
  /** The code a person sees (`ABCD-EFGH`). */
  code: string;
  /** SHA-256 of the secret the daemon keeps. */
  secretHash: string;
  daemonName: string;
  createdAt: number;
  expiresAt: number;
  /** Set when a signed-in person approved it. */
  ownerId?: string;
  status: "pending" | "approved" | "consumed";
}

export interface GithubProfile {
  id: number;
  login: string;
  name?: string | undefined;
  avatarUrl?: string | undefined;
}

/**
 * What the service stores. Two implementations: MongoDB for the real service, memory for tests and for trying it out. The behaviour
 * contract is the same (`store.test.ts` runs on both when a MongoDB is given).
 */
export interface RelayStore {
  /** Signs in or creates the account for a GitHub identity (matched by GitHub's numeric id, never by login: logins are renamed). */
  upsertGithubUser(p: GithubProfile, now: number): Promise<UserDoc>;
  user(id: string): Promise<UserDoc | undefined>;

  createPairing(p: PairingDoc): Promise<void>;
  pairing(code: string): Promise<PairingDoc | undefined>;
  /** Attaches a pending, unexpired pairing to a person. False when it was not pending or is expired. */
  approvePairing(code: string, ownerId: string, now: number): Promise<boolean>;
  /** Takes an approved pairing for good (so its daemon is created once). Returns it, or undefined when it was not approved. */
  consumePairing(code: string): Promise<PairingDoc | undefined>;

  createDaemon(d: DaemonDoc): Promise<void>;
  daemonByTokenHash(hash: string): Promise<DaemonDoc | undefined>;
  daemon(id: string): Promise<DaemonDoc | undefined>;
  daemonsOf(ownerId: string): Promise<DaemonDoc[]>;
  updateDaemon(id: string, patch: { lastSeen?: number; workspaces?: WorkspaceBrief[]; name?: string }): Promise<void>;
  /** Removes a daemon of this person. False when it is not theirs. */
  deleteDaemon(id: string, ownerId: string): Promise<boolean>;

  close(): Promise<void>;
}

/** Everything in memory: what the tests use, and a way to run the service without a database (nothing survives a restart). */
export class MemoryStore implements RelayStore {
  private users = new Map<string, UserDoc>();
  private pairings = new Map<string, PairingDoc>();
  private daemons = new Map<string, DaemonDoc>();
  private seq = 0;

  async upsertGithubUser(p: GithubProfile, now: number): Promise<UserDoc> {
    const found = [...this.users.values()].find((u) => u.githubId === p.id);
    if (found) {
      found.login = p.login;
      if (p.name !== undefined) found.name = p.name;
      if (p.avatarUrl !== undefined) found.avatarUrl = p.avatarUrl;
      return { ...found };
    }
    const u: UserDoc = { id: `u${++this.seq}`, githubId: p.id, login: p.login, createdAt: now, ...(p.name ? { name: p.name } : {}), ...(p.avatarUrl ? { avatarUrl: p.avatarUrl } : {}) };
    this.users.set(u.id, u);
    return { ...u };
  }
  async user(id: string) {
    const u = this.users.get(id);
    return u && { ...u };
  }
  async createPairing(p: PairingDoc) {
    if (this.pairings.has(p.code)) throw new Error("duplicate pairing code");
    this.pairings.set(p.code, { ...p });
  }
  async pairing(code: string) {
    const p = this.pairings.get(code);
    return p && { ...p };
  }
  async approvePairing(code: string, ownerId: string, now: number) {
    const p = this.pairings.get(code);
    if (!p || p.status !== "pending" || p.expiresAt <= now) return false;
    p.status = "approved";
    p.ownerId = ownerId;
    return true;
  }
  async consumePairing(code: string) {
    const p = this.pairings.get(code);
    if (!p || p.status !== "approved") return undefined;
    p.status = "consumed";
    return { ...p };
  }
  async createDaemon(d: DaemonDoc) {
    this.daemons.set(d.id, { ...d, workspaces: [...d.workspaces] });
  }
  async daemonByTokenHash(hash: string) {
    const d = [...this.daemons.values()].find((x) => x.tokenHash === hash);
    return d && { ...d };
  }
  async daemon(id: string) {
    const d = this.daemons.get(id);
    return d && { ...d };
  }
  async daemonsOf(ownerId: string) {
    return [...this.daemons.values()].filter((d) => d.ownerId === ownerId).map((d) => ({ ...d }));
  }
  async updateDaemon(id: string, patch: { lastSeen?: number; workspaces?: WorkspaceBrief[]; name?: string }) {
    const d = this.daemons.get(id);
    if (!d) return;
    Object.assign(d, patch);
  }
  async deleteDaemon(id: string, ownerId: string) {
    const d = this.daemons.get(id);
    if (!d || d.ownerId !== ownerId) return false;
    this.daemons.delete(id);
    return true;
  }
  async close() {}
}
