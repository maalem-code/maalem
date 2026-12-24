import { existsSync } from "node:fs";
import { mkdir, open, readdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { EXTERNAL_ID, agentId, invalid, notFound, type ExternalSession, type KeptSession, type RepoInfo } from "@maalem/protocol";
import type { AgentProvider } from "@maalem/ext-api";
import { freeBytes, MIN_FREE } from "./disk.js";
import { repoFinder } from "./git-place.js";

export interface KeptDeps {
  /** Where the copies are: `<dir>/<agent>/<session id>/`. */
  dir: string;
  history(agent: string): AgentProvider["history"];
  repos(): RepoInfo[];
  workspaceExists(id: string): boolean;
  /** The Maalem sessions that go on with one of the agent's own, by its id. */
  goingOn(agent: string): Map<string, string>;
  /** The list or the progress changed. */
  changed(): void;
  /** Bytes free where the copies go (tests hand in their own). */
  free?(): Promise<number>;
}

/** What `meta.json` holds: the session as its copy tells it, and who kept it. */
type Meta = Omit<KeptSession, "repoId" | "maalemSession">;
export interface KeepItem { id: string; workspaceId?: string | undefined }
export interface KeepFailure { id: string; error: string }

const PROGRESS_MS = 400;
const META = "meta.json";
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const key = (agent: string, id: string) => `${agent}/${id}`;

/**
 * The sessions of agents outside Maalem that a person asked to keep, because agents delete theirs after a while. Each one is a folder: what the
 * provider put there (`history.keep`) and a `meta.json`, written last: a folder without it is a copy that was interrupted. Nothing is in the
 * database, nothing is started, and no worktree is made. Everything that writes is done one at a time; what a person waits for (removing, putting back)
 * goes before the copies that wait.
 */
export class KeptSessions {
  private readonly metas = new Map<string, Meta>();
  private readonly soon: (() => Promise<void>)[] = [];
  private readonly later: (() => Promise<void>)[] = [];
  private running = false;
  /** Requests are numbered: a copy asked for before its session was removed is not made after all. */
  private asked = 0;
  private readonly removedAt = new Map<string, number>();
  private progress: { done: number; total: number } | undefined;
  private told = 0;
  private refreshing: Promise<void> | undefined;

  constructor(private readonly d: KeptDeps) {}

  /** Reads what is kept, and removes what an interrupted copy left. Once, before anything else. */
  async load(): Promise<void> {
    const folders = async (dir: string) => (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory()).map((e) => e.name);
    for (const agent of await folders(this.d.dir)) {
      if (!agentId.safeParse(agent).success) continue;
      for (const id of await folders(path.join(this.d.dir, agent))) {
        if (!EXTERNAL_ID.test(id)) continue;
        const dir = path.join(this.d.dir, agent, id);
        try {
          const text = await readFile(path.join(dir, META), "utf8").catch((e: NodeJS.ErrnoException) => { if (e.code === "ENOENT") return undefined; throw e; });
          if (text === undefined) await rm(dir, { recursive: true, force: true });
          else {
            const m = JSON.parse(text) as Meta;
            if (m.id !== id || m.agent !== agent || typeof m.title !== "string" || typeof m.cwd !== "string" || typeof m.updatedAt !== "number") throw new Error("it does not describe this session");
            this.metas.set(key(agent, id), m);
          }
        } catch (e) {
          console.warn(`maalem: the kept session ${key(agent, id)} is left out: ${msg(e)}`); // and left alone: it may be all there is of it
        }
      }
    }
  }

  get busy(): { done: number; total: number } | undefined {
    return this.progress && { ...this.progress };
  }

  /** The folder of a kept session, to hand to its provider. */
  dirOf(agent: string, id: string): string | undefined {
    return this.metas.has(key(agent, id)) ? this.folder(agent, id) : undefined;
  }

  /** Every kept session, the last used first, with what depends on the moment: its repository, its workspace, the session that goes on with it. */
  list(): KeptSession[] {
    const find = repoFinder(this.d.repos());
    const goingOn = new Map<string, Map<string, string>>();
    return [...this.metas.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map(({ root, workspaceId, ...m }) => {
        if (!goingOn.has(m.agent)) goingOn.set(m.agent, this.d.goingOn(m.agent));
        const session = goingOn.get(m.agent)!.get(m.id);
        return {
          ...m,
          // the repository it was in when it was kept, whose worktree may be gone since
          ...find([root && existsSync(root) ? root : undefined, m.at, m.cwd]),
          ...(workspaceId && this.d.workspaceExists(workspaceId) ? { workspaceId } : {}),
          ...(session ? { maalemSession: session } : {}),
        };
      });
  }

  /** Copies the sessions one at a time (or brings their copies up to date). Returns the ones that failed, which stop none of the others. */
  async keep(agent: string, items: KeepItem[], by: string): Promise<KeepFailure[]> {
    const history = this.provider(agent);
    const wanted = [...new Map(items.map((i) => [i.id, i])).values()];
    if (!wanted.length) return [];
    this.progress = { done: this.progress?.done ?? 0, total: (this.progress?.total ?? 0) + wanted.length };
    this.tell(true);
    const mine = ++this.asked;
    const failed: KeepFailure[] = [];
    let sizes: Promise<Map<string, number>> | undefined;
    await Promise.all(wanted.map((item) => this.next(this.later, async () => {
      try {
        if (!EXTERNAL_ID.test(item.id)) throw invalid("invalid session id");
        if (item.workspaceId && !this.d.workspaceExists(item.workspaceId)) throw notFound("unknown workspace");
        sizes ??= history.list().then((l) => new Map(l.map((s) => [s.id, s.size ?? 0])));
        const size = (await sizes).get(item.id) ?? 0;
        if ((this.removedAt.get(key(agent, item.id)) ?? 0) < mine) await this.copy(agent, item.id, size, { by, workspaceId: item.workspaceId });
      } catch (e) {
        failed.push({ id: item.id, error: msg(e) });
      }
      this.progress!.done++;
      if (this.progress!.done >= this.progress!.total) this.progress = undefined;
      this.tell(!this.progress);
    })));
    return failed;
  }

  /** Deletes copies, and gives up the ones still waiting to be made. The agent's own sessions are not touched. */
  async remove(agent: string, ids: string[]): Promise<void> {
    const mine = ++this.asked;
    for (const id of ids) this.removedAt.set(key(agent, id), mine);
    await this.next(this.soon, async () => {
      try {
        for (const id of ids) {
          const dir = this.dirOf(agent, id);
          if (!dir) continue;
          await rm(path.join(dir, META), { force: true }); // first: what is left of an interrupted removal goes at the next start
          this.metas.delete(key(agent, id));
          await rm(dir, { recursive: true, force: true });
        }
      } finally {
        this.tell(true);
      }
    });
  }

  /** Puts a kept session back in the agent's own history when it is no longer there. Returns the command that goes on with it, if the agent has one. */
  async restore(agent: string, id: string): Promise<string | undefined> {
    const history = this.provider(agent);
    const meta = this.metas.get(key(agent, id));
    if (!meta) throw notFound("this session is not kept");
    if (!history.restore) throw invalid(`the agent "${agent}" cannot take its sessions back`);
    await this.next(this.soon, () => history.restore!(id, this.folder(agent, id)));
    return history.continueCommand?.(id, meta.cwd);
  }

  /** Brings the copies up to date with what the agents added since. One at a time; one that fails keeps what it had. */
  refresh(): Promise<void> {
    return (this.refreshing ??= this.refreshAll().finally(() => (this.refreshing = undefined)));
  }
  private async refreshAll(): Promise<void> {
    let changed = false;
    for (const agent of new Set([...this.metas.values()].map((m) => m.agent))) {
      const history = this.d.history(agent);
      if (!history?.keep) continue; // its extension is off: the copies stay
      const now = await history.list().catch((e) => void console.warn(`maalem: the sessions of ${agent} could not be listed: ${msg(e)}`));
      for (const s of now ?? []) {
        if (s.gone) continue; // a copy left by a Maalem session: the kept one has nothing to take from it
        if ((this.metas.get(key(agent, s.id))?.updatedAt ?? s.updatedAt) === s.updatedAt) continue;
        await this.next(this.later, async () => {
          const before = this.metas.get(key(agent, s.id));
          if (!before) return; // removed meanwhile
          await this.copy(agent, s.id, s.size ?? 0);
          changed ||= this.metas.get(key(agent, s.id))!.updatedAt !== before.updatedAt;
        }).catch((e) => console.warn(`maalem: the kept session ${key(agent, s.id)} could not be brought up to date: ${msg(e)}`));
      }
    }
    if (changed) this.tell(true);
  }

  private folder(agent: string, id: string): string {
    // both become names of folders: refused here too, whoever asks
    if (!agentId.safeParse(agent).success || !EXTERNAL_ID.test(id)) throw invalid("invalid session id");
    return path.join(this.d.dir, agent, id);
  }

  private provider(agent: string): NonNullable<AgentProvider["history"]> & { keep(id: string, dir: string): Promise<ExternalSession> } {
    const history = this.d.history(agent);
    if (!history?.keep) throw invalid(`the sessions of the agent "${agent}" cannot be kept`);
    return history as ReturnType<KeptSessions["provider"]>;
  }

  /** One copy, new or brought up to date. Only called from the queue. */
  private async copy(agent: string, id: string, size: number, asked?: { by: string; workspaceId?: string | undefined }): Promise<void> {
    const dir = this.folder(agent, id);
    const before = this.metas.get(key(agent, id));
    await mkdir(this.d.dir, { recursive: true, mode: 0o700 }); // conversations: for this account only
    const more = size - (before?.size ?? 0);
    if (more > 0 && (await (this.d.free ?? (() => freeBytes(this.d.dir)))()) - more < MIN_FREE) throw new Error("not enough room on the disk: at least 1 GB must stay free");
    if (!before && existsSync(path.join(dir, META))) throw new Error("another kept session is in its folder"); // unreadable, or a name that differs only by its case
    await mkdir(dir, { recursive: true, mode: 0o700 });
    try {
      const { repoId: _, root: __, ...session } = await this.provider(agent).keep(id, dir);
      const place = repoFinder([])([session.at, session.cwd]).root ?? before?.root;
      const workspaceId = asked?.workspaceId ?? before?.workspaceId;
      const keptBy = before ? before.keptBy : asked?.by;
      const meta: Meta = { ...session, id, agent, keptAt: before?.keptAt ?? Date.now(), ...(keptBy ? { keptBy } : {}), ...(workspaceId ? { workspaceId } : {}), ...(place ? { root: place } : {}) };
      await writeWhole(path.join(dir, META), JSON.stringify(meta, null, 1));
      this.metas.set(key(agent, id), meta);
    } catch (e) {
      if (!before) await rm(dir, { recursive: true, force: true }).catch(() => {});
      throw e;
    }
  }

  /** Runs `job` when its turn comes: after the one that runs, `soon` before `later`. */
  private next<T>(line: (() => Promise<void>)[], job: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      line.push(() => (async () => job())().then(resolve, reject)); // one that throws at once must not stop the line
      if (!this.running) void this.work();
    });
  }
  private async work(): Promise<void> {
    this.running = true;
    for (let job = this.soon.shift() ?? this.later.shift(); job; job = this.soon.shift() ?? this.later.shift()) await job();
    this.running = false;
  }

  /** Progress is told a few times a second at most; what matters (`now`) always. */
  private tell(now: boolean): void {
    if (!now && Date.now() - this.told < PROGRESS_MS) return;
    this.told = Date.now();
    this.d.changed();
  }
}

/** Never leaves half a file under the name. */
async function writeWhole(file: string, text: string): Promise<void> {
  const tmp = `${file}.tmp`;
  const fh = await open(tmp, "w", 0o600);
  try {
    await fh.writeFile(text);
    await fh.sync();
  } finally {
    await fh.close();
  }
  await rename(tmp, file);
}
