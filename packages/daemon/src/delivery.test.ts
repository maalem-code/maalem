import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DeliveryService, commitAll, createPullRequest, inspectMount, mergeLocal, pushBranch, type GitMount } from "./delivery.js";
import { createWorktree } from "./git.js";
import type { Session } from "./session.js";
import { Store } from "./store.js";

const env = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
Object.assign(process.env, env);
const sh = (cwd: string, ...a: string[]) => execFileSync("git", a, { cwd, encoding: "utf8" }).trim();
const root = mkdtempSync(path.join(os.tmpdir(), "maalem-delivery-"));
let n = 0;

/** A source repo on `main` with a bare remote `origin`, and a session worktree on its own branch. */
async function fixture(opts: { remote?: boolean } = { remote: true }) {
  const name = `repo${++n}`;
  const dir = path.join(root, name);
  execFileSync("mkdir", ["-p", dir]);
  sh(dir, "init", "-q", "-b", "main");
  writeFileSync(path.join(dir, "README.md"), "# hi\n");
  sh(dir, "add", ".");
  sh(dir, "commit", "-q", "-m", "init");
  let bare = "";
  if (opts.remote !== false) {
    bare = path.join(root, `${name}.git`);
    sh(root, "init", "-q", "--bare", bare);
    sh(dir, "remote", "add", "origin", bare);
  }
  const root2 = sh(dir, "rev-parse", "--show-toplevel");
  const wt = await createWorktree(root2, `s${n}`);
  const m: GitMount = { dir: wt.dir, repoRoot: wt.repoRoot, branch: wt.branch, base: wt.base };
  return { src: root2, bare, m, id: `s${n}` };
}

describe("inspect and commit", () => {
  test("fresh worktree: clean, nothing ahead, mergeable, target is the source branch", async () => {
    const { m } = await fixture();
    expect(await inspectMount(m)).toMatchObject({ dirty: false, changedFiles: 0, ahead: 0, target: "main", mergeable: "clean", remotes: ["origin"] });
  });
  test("dirty -> commit -> ahead; nothing to commit is an error", async () => {
    const { m } = await fixture();
    writeFileSync(path.join(m.dir, "a.txt"), "a");
    writeFileSync(path.join(m.dir, "b.txt"), "b");
    expect(await inspectMount(m)).toMatchObject({ dirty: true, changedFiles: 2 });
    const sha = await commitAll(m, "add a and b");
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    expect(await inspectMount(m)).toMatchObject({ dirty: false, ahead: 1 });
    await expect(commitAll(m, "again")).rejects.toThrow("nothing to commit");
    expect(sh(m.dir, "log", "-1", "--format=%s")).toBe("add a and b");
  });
  test(".gitignore is respected when committing", async () => {
    const { m } = await fixture();
    writeFileSync(path.join(m.dir, ".gitignore"), "secret.txt\n");
    writeFileSync(path.join(m.dir, "secret.txt"), "s");
    writeFileSync(path.join(m.dir, "ok.txt"), "o");
    await commitAll(m, "x");
    expect(sh(m.dir, "ls-files").split("\n").sort()).toEqual([".gitignore", "README.md", "ok.txt"]);
  });
});

describe("local merge", () => {
  test("merges with a merge commit into the source branch", async () => {
    const { m, src } = await fixture();
    writeFileSync(path.join(m.dir, "feature.txt"), "f");
    await commitAll(m, "feature");
    const res = await mergeLocal(m, "Merge session");
    expect(res.target).toBe("main");
    expect(existsSync(path.join(src, "feature.txt"))).toBe(true);
    expect(sh(src, "rev-list", "--parents", "-n", "1", "HEAD").split(" ")).toHaveLength(3); // two parents: --no-ff
    expect(sh(src, "log", "-1", "--format=%s")).toBe("Merge session");
  });
  test("refuses uncommitted session work, an empty branch, and a dirty or detached source", async () => {
    const a = await fixture();
    writeFileSync(path.join(a.m.dir, "x.txt"), "x");
    await expect(mergeLocal(a.m, "m")).rejects.toThrow("commit the session's changes first");
    const b = await fixture();
    await expect(mergeLocal(b.m, "m")).rejects.toThrow("nothing to merge");
    const c = await fixture();
    writeFileSync(path.join(c.m.dir, "x.txt"), "x");
    await commitAll(c.m, "x");
    writeFileSync(path.join(c.src, "README.md"), "changed in source\n"); // tracked file modified, uncommitted
    await expect(mergeLocal(c.m, "m")).rejects.toThrow("uncommitted changes");
    expect(readFileSync(path.join(c.src, "README.md"), "utf8")).toBe("changed in source\n"); // untouched
    const d = await fixture();
    writeFileSync(path.join(d.m.dir, "x.txt"), "x");
    await commitAll(d.m, "x");
    sh(d.src, "checkout", "-q", "--detach");
    await expect(mergeLocal(d.m, "m")).rejects.toThrow("detached HEAD");
  });
  test("a conflict is detected before touching the source checkout", async () => {
    const { m, src } = await fixture();
    writeFileSync(path.join(m.dir, "README.md"), "# from session\n");
    await commitAll(m, "session edit");
    writeFileSync(path.join(src, "README.md"), "# from main\n");
    sh(src, "commit", "-q", "-am", "main edit");
    expect((await inspectMount(m)).mergeable).toBe("conflict");
    const head = sh(src, "rev-parse", "HEAD");
    await expect(mergeLocal(m, "m")).rejects.toThrow("would conflict");
    expect(sh(src, "rev-parse", "HEAD")).toBe(head);
    expect(sh(src, "status", "--porcelain")).toBe("");
  });
});

describe("push", () => {
  test("pushes the session branch to the remote, never forced; unknown remotes are refused", async () => {
    const { m, bare } = await fixture();
    writeFileSync(path.join(m.dir, "p.txt"), "p");
    await commitAll(m, "p");
    await expect(pushBranch(m, "nope")).rejects.toThrow('unknown remote "nope"');
    await pushBranch(m, "origin");
    expect(sh(bare, "branch", "--list", m.branch).replace("*", "").trim()).toBe(m.branch);
    expect(sh(m.dir, "rev-parse", "--abbrev-ref", `${m.branch}@{upstream}`)).toBe(`origin/${m.branch}`);
  });
  test("no remote at all", async () => {
    const { m } = await fixture({ remote: false });
    await expect(pushBranch(m, "origin")).rejects.toThrow("available: none");
  });
});

describe("pull request (fake gh)", () => {
  const gh = path.join(root, "fake-gh.sh");
  const log = path.join(root, "gh-args.txt");
  beforeAll(() => {
    writeFileSync(gh, `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a" >> "${log}"; done\nprintf 'Creating pull request\\nhttps://github.com/acme/app/pull/42\\n'\n`);
    chmodSync(gh, 0o755);
    process.env.MAALEM_GH = gh;
  });
  afterAll(() => {
    delete process.env.MAALEM_GH;
  });
  test("passes title, body, head and base as separate arguments (no shell) and returns the URL", async () => {
    const { m } = await fixture();
    const body = 'Fixes "quotes" and $(rm -rf /) `x` ; echo pwned\nline 2';
    const url = await createPullRequest(m, { title: "My PR", body, base: "main" });
    expect(url).toBe("https://github.com/acme/app/pull/42");
    const args = readFileSync(log, "utf8");
    expect(args).toContain(`--head\n${m.branch}\n`);
    expect(args).toContain("--base\nmain\n");
    expect(args).toContain("--title\nMy PR\n");
    expect(args).toContain("$(rm -rf /)");
  });
  test("a missing gh binary and an answer without URL are clear errors", async () => {
    const { m } = await fixture();
    process.env.MAALEM_GH = path.join(root, "does-not-exist");
    await expect(createPullRequest(m, { title: "t", body: "", base: "main" })).rejects.toThrow("not installed");
    const silent = path.join(root, "silent-gh.sh");
    writeFileSync(silent, "#!/bin/sh\necho nothing useful\n");
    chmodSync(silent, 0o755);
    process.env.MAALEM_GH = silent;
    await expect(createPullRequest(m, { title: "t", body: "", base: "main" })).rejects.toThrow("did not return a pull request URL");
    process.env.MAALEM_GH = gh;
  });
});

describe("DeliveryService: order and guards", () => {
  const gh = path.join(root, "fake-gh2.sh");
  beforeAll(() => {
    writeFileSync(gh, "#!/bin/sh\necho https://github.com/acme/app/pull/7\n");
    chmodSync(gh, 0o755);
    process.env.MAALEM_GH = gh;
  });

  async function twoSessions() {
    const store = new Store(mkdtempSync(path.join(os.tmpdir(), "maalem-dsvc-")));
    store.workspaces.insertRepo({ id: "r", name: "app", path: "/x", createdAt: 1 });
    store.tasks.insertTask({ id: "t", title: "T", description: "", status: "open", repoIds: [], createdAt: 1 });
    const sessions: Record<string, any> = {};
    const mk = async (label: string) => {
      const f = await fixture();
      const now = Date.now();
      store.sessions.insertSession({ id: f.id, repo_root: f.src, worktree_dir: f.m.dir, branch: f.m.branch, base: f.m.base, title: label, state: "idle", acp_session_id: null, mode: null, created_at: now, updated_at: now, cwd: null, task_id: "t" });
      sessions[f.id] = { id: f.id, taskId: "t", state: "idle", mounts: [{ name: "app", repoId: "r", ...f.m }] };
      writeFileSync(path.join(f.m.dir, `${label}.txt`), label);
      return f;
    };
    const first = await mk("api");
    const second = await mk("ui");
    const changed: (string | undefined)[] = [];
    const svc = new DeliveryService({ store, session: (id) => sessions[id] as Session, tasks: () => [{ id: "t" }], changed: (t) => changed.push(t) });
    return { store, sessions, first, second, svc, changed };
  }

  test("sessions land in order; a later one is blocked until the earlier is delivered", async () => {
    const { svc, first, second, store } = await twoSessions();
    let items = await svc.items("t");
    expect(items.map((i) => i.session)).toEqual([first.id, second.id]); // creation order = rank
    expect(items[1]!.blockedBy).toEqual([{ session: first.id, mount: "app" }]);
    expect(items[0]!.blockedBy).toEqual([]);

    for (const f of [first, second]) {
      await svc.commit(f.id, "app", `work ${f.id}`);
      await svc.push(f.id, "app");
    }
    await expect(svc.pullRequest(second.id, "app", "UI", "")).rejects.toThrow("earlier session of the task is not delivered");
    const url = await svc.pullRequest(first.id, "app", "API", "");
    expect(url).toBe("https://github.com/acme/app/pull/7");
    items = await svc.items("t");
    expect(items[0]).toMatchObject({ state: "pr", prUrl: url });
    expect(items[1]!.blockedBy).toEqual([]);
    await svc.pullRequest(second.id, "app", "UI", "Depends on the API PR");
    expect((await svc.items("t")).every((i) => i.state === "pr")).toBe(true);
    await expect(svc.pullRequest(second.id, "app", "again", "")).rejects.toThrow("already open");

    // persisted
    expect(store.sessions.getDelivery(first.id, "app")).toMatchObject({ state: "pr", prUrl: url });
  });

  test("reordering changes who blocks whom; ignoring the order is explicit", async () => {
    const { svc, first, second, store } = await twoSessions();
    store.sessions.setTaskOrder("t", [second.id, first.id]);
    const items = await svc.items("t");
    expect(items.map((i) => i.session)).toEqual([second.id, first.id]);
    expect(items[1]!.blockedBy).toHaveLength(1);
    await svc.commit(first.id, "app", "api");
    await svc.push(first.id, "app");
    await expect(svc.pullRequest(first.id, "app", "API", "")).rejects.toThrow("earlier session");
    await svc.pullRequest(first.id, "app", "API", "", true); // human override
  });

  test("an earlier session with nothing to deliver does not block", async () => {
    const { svc, first, second, store } = await twoSessions();
    execFileSync("rm", [path.join(first.m.dir, "api.txt")]);
    expect((await svc.items("t"))[1]!.blockedBy).toEqual([]);
    void store;
    void second;
  });

  test("guards: busy agent, uncommitted work, missing push, merge order, merged is final", async () => {
    const { svc, first, second, sessions } = await twoSessions();
    sessions[first.id].state = "working";
    await expect(svc.commit(first.id, "app", "x")).rejects.toThrow("agent is working");
    sessions[first.id].state = "idle";
    await expect(svc.push(first.id, "app")).rejects.toThrow("commit the session's changes first");
    await svc.commit(first.id, "app", "api");
    await expect(svc.pullRequest(first.id, "app", "t", "")).rejects.toThrow("push the branch first");
    await svc.commit(second.id, "app", "ui");
    await expect(svc.merge(second.id, "app", "m")).rejects.toThrow("earlier session"); // order applies to merges too
    await svc.merge(first.id, "app", "Merge api");
    expect((await svc.items("t"))[0]).toMatchObject({ state: "merged", mergedInto: "main" });
    await expect(svc.merge(first.id, "app", "again")).rejects.toThrow("already merged");
    await svc.merge(second.id, "app", "Merge ui");
    expect(existsSync(path.join(second.src, "ui.txt"))).toBe(true);
    await expect(svc.pullRequest("ghost", "app", "t", "")).rejects.toThrow("unknown session");
  });
});
