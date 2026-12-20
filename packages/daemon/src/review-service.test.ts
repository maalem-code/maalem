import { describe, expect, test } from "bun:test";
import type { CommentStatus, ReviewComment, UserInfo } from "@maalem/protocol";
import { ReviewService, type Reviewer, type ReviewTarget } from "./review-service.js";

const member = (id: string): UserInfo => ({ id, name: id, role: "member" }) as UserInfo;
const admin = { id: "root", name: "root", role: "admin" } as UserInfo;

class Target implements ReviewTarget {
  notes: [string, Record<string, unknown>][] = [];
  prompts: string[] = [];
  accept = true;
  constructor(public id = "s1", public title = "Fix login", public state = "idle", public reviewOf?: string, public parts = [{ mount: "app", diff: "+x" }]) {}
  diff = async () => this.parts;
  note(k: string, d: Record<string, unknown>) { this.notes.push([k, d]); }
  async prompt(text: string, onAccepted?: () => void) {
    this.prompts.push(text);
    if (this.accept) onAccepted?.();
  }
}
class Rev implements Reviewer {
  id = "rev";
  state = "idle";
  notes: string[] = [];
  prompts: string[] = [];
  models: string[] = [];
  failModel = false;
  note(_k: "error", d: { message: string }) { this.notes.push(d.message); }
  async setConfigOption(_c: string, v: string) { if (this.failModel) throw new Error("nope"); this.models.push(v); }
  async prompt(t: string) { this.prompts.push(t); }
}

function make(o: { provider?: unknown; revState?: string } = {}) {
  const store: ReviewComment[] = [];
  const changed: string[] = [];
  const started: string[] = [];
  const rev = new Rev();
  if (o.revState) rev.state = o.revState;
  const svc = new ReviewService<Target, Rev>({
    comments: {
      list: (sid) => store.filter((c) => c.session === sid),
      insert: (c) => void store.push(c),
      delete: (_s, id) => void store.splice(store.findIndex((c) => c.id === id), 1),
      setStatus: (_s, ids, st: CommentStatus) => { store.filter((c) => ids.includes(c.id)).forEach((c) => (c.status = st)); return ids.length; },
    },
    commentsChanged: (sid) => void changed.push(sid),
    provider: (id) => ("provider" in o ? (o.provider as never) : id === "agent-x" || id === "claude-code" ? { label: "X" } : undefined),
    defaultAgent: "claude-code",
    startReviewer: async (_t, agent, _me, title) => { started.push(`${agent}|${title}`); return rev; },
    newId: (() => { let n = 0; return () => `c${++n}`; })(),
    now: () => 7,
  });
  return { svc, store, changed, started, rev };
}
const add = { t: "comment_add" as const, session: "s1", path: "a.ts", side: "new" as const, line: 3, lineText: "x", text: "why?" };

describe("ReviewService comments", () => {
  test("a comment is stored open, announced, and recorded as an event with its author", () => {
    const { svc, store, changed } = make();
    const t = new Target();
    svc.add(t, member("ana"), add);
    expect(store[0]).toMatchObject({ id: "c1", session: "s1", status: "open", author: "ana", createdAt: 7, text: "why?" });
    expect(changed).toEqual(["s1"]);
    expect(t.notes[0]).toEqual(["review_comment", { path: "a.ts", line: 3, side: "new", text: "why?", by: "ana" }]);
  });
  test("only the author or an admin deletes a person's comment; anyone may discard an agent's proposal", () => {
    const { svc, store } = make();
    const t = new Target();
    svc.add(t, member("ana"), add);
    expect(() => svc.remove(t, member("bob"), "c1")).toThrow("only the author");
    svc.remove(t, admin, "c1");
    expect(store).toEqual([]);
    store.push({ id: "p", session: "s1", author: "agent:claude-code", status: "proposed" } as ReviewComment);
    svc.remove(t, member("bob"), "p");
    expect(store).toEqual([]);
    expect(t.notes.at(-1)![0]).toBe("review_comment_deleted");
  });
  test("status changes keep the old status in the audit and flag proposals", () => {
    const { svc, store } = make();
    const t = new Target();
    store.push({ id: "p", session: "s1", author: "agent:x", status: "proposed", path: "a", line: 1 } as ReviewComment);
    svc.setStatus(t, member("ana"), "p", "open");
    expect(store[0]!.status).toBe("open");
    expect(t.notes[0]![1]).toMatchObject({ from: "proposed", status: "open", by: "ana", proposed: true });
    expect(() => svc.setStatus(t, member("ana"), "nope", "open")).toThrow("unknown comment");
  });
});

describe("ReviewService.send", () => {
  test("refuses with nothing to send, and while the agent is busy", () => {
    const { svc } = make();
    expect(() => svc.send(new Target(), member("ana"))).toThrow("no open review comment");
    const busy = new Target("s1", "t", "working");
    expect(() => svc.send(busy, member("ana"), "general remark")).toThrow("busy");
  });
  test("a general remark alone is enough", async () => {
    const { svc } = make();
    const t = new Target();
    await svc.send(t, member("ana"), "looks fine");
    expect(t.prompts).toHaveLength(1);
    expect(t.prompts[0]).toContain("looks fine");
  });
  test("only open comments go, and they become sent only once the agent accepted the prompt", async () => {
    const { svc, store } = make();
    const t = new Target();
    svc.add(t, member("ana"), add);
    store.push({ id: "prop", session: "s1", status: "proposed", text: "agent idea" } as ReviewComment);
    t.accept = false;
    await svc.send(t, member("ana"));
    expect(store.map((c) => c.status)).toEqual(["open", "proposed"]);
    expect(t.prompts[0]).not.toContain("agent idea");
    t.accept = true;
    await svc.send(t, member("ana"));
    expect(store.map((c) => c.status)).toEqual(["sent", "proposed"]);
  });
});

describe("ReviewService.startReview", () => {
  test("refuses a reviewer, a busy session, an unknown or unavailable agent, and an empty change", async () => {
    const { svc } = make();
    await expect(svc.startReview(new Target("s", "t", "idle", "other"), member("a"), {})).rejects.toThrow("cannot be reviewed");
    await expect(svc.startReview(new Target("s", "t", "working"), member("a"), {})).rejects.toThrow("busy");
    await expect(svc.startReview(new Target(), member("a"), { agent: "nope" })).rejects.toThrow('unknown agent "nope"');
    const down = make({ provider: { label: "Gem", availability: async () => ({ ok: false, reason: "not installed" }) } });
    await expect(down.svc.startReview(new Target(), member("a"), {})).rejects.toThrow("Gem is not available: not installed");
    await expect(svc.startReview(new Target("s", "t", "idle", undefined, [{ mount: "a", diff: "  \n" }]), member("a"), {})).rejects.toThrow("nothing to review");
  });
  test("starts the default agent, titles it, records the request and prompts it with the diff", async () => {
    const { svc, started, rev } = make();
    const t = new Target();
    await svc.startReview(t, member("ana"), { model: "big" });
    expect(started).toEqual(["claude-code|Relecture : Fix login"]);
    expect(t.notes[0]).toEqual(["review_requested", { by: "ana", reviewer: "rev", agent: "claude-code" }]);
    expect(rev.models).toEqual(["big"]);
    expect(rev.prompts[0]).toContain("+x");
  });
  test("a model that cannot be chosen is reported on the reviewer, which still reviews", async () => {
    const { svc, rev } = make();
    rev.failModel = true;
    await svc.startReview(new Target(), member("a"), { model: "big" });
    expect(rev.notes[0]).toContain('could not select the model "big": nope');
    expect(rev.prompts).toHaveLength(1);
  });
  test("a reviewer that did not come up idle is left alone", async () => {
    const { svc, rev } = make({ revState: "failed" });
    await svc.startReview(new Target(), member("a"), {});
    expect(rev.prompts).toEqual([]);
  });
  test("the title is cut to 80 characters", async () => {
    const { svc, started } = make();
    await svc.startReview(new Target("s", "x".repeat(200)), member("a"), { agent: "agent-x" });
    expect(started[0]!.split("|")[1]).toHaveLength(80);
  });
});
