// Headless end-to-end check of the spike: create a session, auto-approve, read the diff, replay events.
// usage: tsx scripts/spike-e2e.ts <repo-path> [prompt]
import WebSocket from "ws";

const repo = process.argv[2];
const prompt = process.argv[3] ?? "Create a file hello.txt containing exactly: bonjour maalem. Do nothing else.";
if (!repo) throw new Error("usage: spike-e2e.ts <repo-path> [prompt]");

const url = `ws://127.0.0.1:${process.env.PORT ?? 4317}/ws`;
const auth = { headers: { authorization: `Bearer ${process.env.MAALEM_TOKEN ?? ""}` } }; // the owner token printed at first start (or in <data>/owner.token)
const ws = new WebSocket(url, auth);
const kinds: Record<string, number> = {};
let sessionId = "";
let lastSeq = 0;
let turnDone = false;
const t0 = Date.now();
const log = (...a: unknown[]) => console.log(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a);

const timeout = setTimeout(() => {
  log("TIMEOUT");
  process.exit(2);
}, 180_000);

ws.on("open", () => {
  ws.send(JSON.stringify({ t: "hello", cursors: {} }));
  ws.send(JSON.stringify({ t: "create", repo, prompt }));
});

ws.on("message", (raw) => {
  const m = JSON.parse(String(raw));
  if (m.t === "error") return log("ERROR from daemon:", m.message);
  if (m.t === "sessions") return;
  if (m.t === "diff") {
    const diffText = m.parts.map((p: { diff: string }) => p.diff).join("");
    const statusText = m.parts.map((p: { status: string }) => p.status).join("");
    if (!turnDone) return log("(intermediate live diff, files:", (diffText.match(/^diff --git/gm) ?? []).length + ")");
    log("DIFF status:\n" + statusText + "\nDIFF:\n" + diffText);
    // replay check: a fresh client with an empty cursor must receive the whole log
    const ws2 = new WebSocket(url, auth);
    let replayed = 0;
    ws2.on("open", () => ws2.send(JSON.stringify({ t: "hello", cursors: {} })));
    ws2.on("message", (r2) => {
      const x = JSON.parse(String(r2));
      if (x.t === "event" && x.replay) replayed++;
    });
    setTimeout(() => {
      log(`REPLAY: fresh client received ${replayed} events (log has ${lastSeq})`);
      log("event kinds:", JSON.stringify(kinds));
      clearTimeout(timeout);
      process.exit(replayed >= lastSeq ? 0 : 1);
    }, 1500);
    return;
  }
  if (m.t !== "event") return;
  const ev = m.ev;
  sessionId = m.session;
  lastSeq = Math.max(lastSeq, ev.seq);
  kinds[ev.kind] = (kinds[ev.kind] ?? 0) + 1;
  switch (ev.kind) {
    case "worktree":
      log("worktree", ev.data.cwd, JSON.stringify(ev.data.mounts));
      break;
    case "session_created":
      log("mode:", ev.data.mode);
      break;
    case "initialized":
      log("initialized", JSON.stringify(ev.data).slice(0, 400));
      break;
    case "permission": {
      const opts = ev.data.options as { optionId: string; kind: string; name: string }[];
      const pick = opts.find((o) => o.kind === "allow_once") ?? opts[0];
      log("permission asked:", ev.data.toolCall?.title, "->", pick.name);
      ws.send(JSON.stringify({ t: "permission", session: sessionId, id: ev.data.id, optionId: pick.optionId }));
      break;
    }
    case "update":
      if (ev.data.sessionUpdate === "tool_call" || ev.data.sessionUpdate === "tool_call_update") {
        if (ev.data.status === "completed" || ev.data.sessionUpdate === "tool_call") log("tool", ev.data.sessionUpdate, ev.data.status ?? "", ev.data.title ?? "");
      }
      break;
    case "state":
      log("state ->", ev.data.state);
      break;
    case "agent_log":
      if (/error|fail|auth|login/i.test(ev.data.text)) log("agent stderr:", ev.data.text.trim().slice(0, 300));
      break;
    case "error":
      log("session error:", ev.data.message);
      break;
    case "turn_end":
      log("turn_end", ev.data.stopReason);
      turnDone = true;
      setTimeout(() => ws.send(JSON.stringify({ t: "diff", session: sessionId })), 1200);
      break;
  }
});
