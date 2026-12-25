import { toolMetaOf, type SessionEvent } from "@maalem/protocol";

const clip = (t: string, n: number) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

/**
 * The gist of a Maalem session as plain text: its title, what was first asked, and the last exchanges (a person's prompt, then
 * what the agent answered in that turn). Read from the event log; tool calls and thoughts are left out. Pure.
 */
export function digestSession(title: string, events: SessionEvent[], last = 6): string {
  const turns: { who: "Person" | "Agent"; text: string }[] = [];
  let agent: { who: "Agent"; text: string } | null = null;
  // what an adopted session said before it came here counts as said
  const all = events.flatMap((e) => (e.kind === "imported" ? ((e.data as { entries?: SessionEvent[] }).entries ?? []) : [e]));
  for (const ev of all) {
    const d = ev.data as { text?: string; sessionUpdate?: string; content?: { text?: string } | unknown[]; toolName?: string; parentToolCallId?: string | null; _meta?: unknown } | undefined;
    if (ev.kind === "user_prompt") {
      agent = null;
      if (typeof d?.text === "string" && d.text.trim()) turns.push({ who: "Person", text: d.text });
    } else if (ev.kind === "update" && d?.sessionUpdate === "user_message_chunk" && !toolMetaOf(d).parentId) {
      // written elsewhere (the Claude app): the agent hands it back instead of a `user_prompt`
      agent = null;
      const t = Array.isArray(d.content) ? "" : (d.content?.text ?? "");
      if (t.trim()) turns.push({ who: "Person", text: t });
    } else if (ev.kind === "update" && d?.sessionUpdate === "agent_message_chunk" && !toolMetaOf(d).parentId) {
      const t = Array.isArray(d.content) ? "" : (d.content?.text ?? "");
      if (!agent) {
        agent = { who: "Agent", text: "" };
        turns.push(agent);
      }
      agent.text += t;
    } else if (ev.kind === "update" && d?.sessionUpdate === "tool_call") {
      agent = null; // the next words are a new message
    }
  }
  const said = turns.filter((t) => t.text.trim());
  const first = said.find((t) => t.who === "Person")?.text;
  return [`Title: ${title || "(untitled)"}`, first ? `First request: ${clip(first.replace(/\s+/g, " "), 300)}` : "", "Last exchanges:", ...said.slice(-last).map((t) => `${t.who}: ${clip(t.text.replace(/\s+/g, " ").trim(), 700)}`)].filter(Boolean).join("\n");
}
