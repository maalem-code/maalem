import { randomUUID } from "node:crypto";
import { MongoClient, type Collection, type Db } from "mongodb";
import type { WorkspaceBrief } from "@maalem/protocol";
import type { DaemonDoc, GithubProfile, PairingDoc, RelayStore, UserDoc } from "./store.js";

// Stored documents use `_id` for our ids; the interface exposes `id`.
type UserRow = Omit<UserDoc, "id"> & { _id: string };
type DaemonRow = Omit<DaemonDoc, "id"> & { _id: string };
type PairingRow = Omit<PairingDoc, "code"> & { _id: string };

const toUser = (r: UserRow): UserDoc => {
  const { _id, ...rest } = r;
  return { id: _id, ...rest };
};
const toDaemon = (r: DaemonRow): DaemonDoc => {
  const { _id, ...rest } = r;
  return { id: _id, ...rest };
};
const toPairing = (r: PairingRow): PairingDoc => {
  const { _id, ...rest } = r;
  return { code: _id, ...rest };
};

/** The service's database: four small collections, indexed for what the service looks up. */
export class MongoStore implements RelayStore {
  private constructor(
    private readonly client: MongoClient,
    private readonly users: Collection<UserRow>,
    private readonly pairings: Collection<PairingRow>,
    private readonly daemons: Collection<DaemonRow>,
  ) {}

  /** `dbName` defaults to the one in the URI, else `maalem_relay`. */
  static async connect(uri: string, dbName?: string): Promise<MongoStore> {
    const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
    await client.connect();
    const db: Db = client.db(dbName);
    const s = new MongoStore(client, db.collection<UserRow>("users"), db.collection<PairingRow>("pairings"), db.collection<DaemonRow>("daemons"));
    await s.users.createIndex({ githubId: 1 }, { unique: true });
    await s.daemons.createIndex({ tokenHash: 1 }, { unique: true });
    await s.daemons.createIndex({ ownerId: 1 });
    // pairings clean themselves up: a day after they expired nobody needs them
    await s.pairings.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 24 * 3600 });
    return s;
  }

  async upsertGithubUser(p: GithubProfile, now: number): Promise<UserDoc> {
    const set: Partial<UserRow> = { login: p.login, ...(p.name !== undefined ? { name: p.name } : {}), ...(p.avatarUrl !== undefined ? { avatarUrl: p.avatarUrl } : {}) };
    const row = await this.users.findOneAndUpdate(
      { githubId: p.id },
      { $set: set, $setOnInsert: { _id: randomUUID(), githubId: p.id, createdAt: now } },
      { upsert: true, returnDocument: "after" },
    );
    if (!row) throw new Error("could not store the user");
    return toUser(row);
  }
  async user(id: string) {
    const r = await this.users.findOne({ _id: id });
    return r ? toUser(r) : undefined;
  }
  async createPairing(p: PairingDoc) {
    const { code, ...rest } = p;
    await this.pairings.insertOne({ _id: code, ...rest });
  }
  async pairing(code: string) {
    const r = await this.pairings.findOne({ _id: code });
    return r ? toPairing(r) : undefined;
  }
  async approvePairing(code: string, ownerId: string, now: number) {
    const r = await this.pairings.updateOne({ _id: code, status: "pending", expiresAt: { $gt: now } }, { $set: { status: "approved", ownerId } });
    return r.modifiedCount === 1;
  }
  async consumePairing(code: string) {
    const r = await this.pairings.findOneAndUpdate({ _id: code, status: "approved" }, { $set: { status: "consumed" } }, { returnDocument: "after" });
    return r ? toPairing(r) : undefined;
  }
  async createDaemon(d: DaemonDoc) {
    const { id, ...rest } = d;
    await this.daemons.insertOne({ _id: id, ...rest });
  }
  async daemonByTokenHash(hash: string) {
    const r = await this.daemons.findOne({ tokenHash: hash });
    return r ? toDaemon(r) : undefined;
  }
  async daemon(id: string) {
    const r = await this.daemons.findOne({ _id: id });
    return r ? toDaemon(r) : undefined;
  }
  async daemonsOf(ownerId: string) {
    return (await this.daemons.find({ ownerId }).toArray()).map(toDaemon);
  }
  async updateDaemon(id: string, patch: { lastSeen?: number; workspaces?: WorkspaceBrief[]; name?: string }) {
    await this.daemons.updateOne({ _id: id }, { $set: patch });
  }
  async deleteDaemon(id: string, ownerId: string) {
    const r = await this.daemons.deleteOne({ _id: id, ownerId });
    return r.deletedCount === 1;
  }
  async close() {
    await this.client.close();
  }
}
