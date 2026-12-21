import { describe, expect, test } from "vitest";
import { computed, ref } from "vue";
import type { ClientMessage, HandoffInfo, TaskInfo, WorkspaceInfo } from "@maalem/protocol";
import { createTasks } from "./tasks";

const task = (id: string, workspaceId: string) => ({ id, workspaceId }) as unknown as TaskInfo;

describe("tasks slice", () => {
  test("tasks are scoped to the workspace and found by id", () => {
    const ws = ref({ id: "w1" } as WorkspaceInfo);
    const t = createTasks({ send: () => {}, workspace: computed(() => ws.value) });
    t.setTasks([task("a", "w1"), task("b", "w2")]);
    expect(t.wsTasks.value.map((x) => x.id)).toEqual(["a"]);
    expect(t.taskOf("b")?.id).toBe("b");
    expect(t.taskOf(undefined)).toBeUndefined();
    ws.value = { id: "w2" } as WorkspaceInfo;
    expect(t.wsTasks.value.map((x) => x.id)).toEqual(["b"]);
  });
  test("messages carry the workspace and the optional fields", () => {
    const sent: ClientMessage[] = [];
    const t = createTasks({ send: (m) => sent.push(m), workspace: computed(() => ({ id: "w1" }) as WorkspaceInfo) });
    t.createTask("T", "d", ["r"]);
    t.saveContract("a", "c", "", true);
    t.decideHandoff("h", "reject", { reason: "no" });
    expect(sent).toEqual([
      { t: "task_create", title: "T", description: "d", repoIds: ["r"], workspaceId: "w1" },
      { t: "contract_save", taskId: "a", content: "c", summary: undefined, notify: true },
      { t: "handoff_decide", id: "h", decision: "reject", reason: "no" },
    ]);
  });
  test("pending handoffs", () => {
    const t = createTasks({ send: () => {}, workspace: computed(() => undefined) });
    t.setHandoffs([{ id: "1", status: "pending" }, { id: "2", status: "approved" }] as unknown as HandoffInfo[]);
    expect(t.pendingHandoffs.value.map((h) => h.id)).toEqual(["1"]);
  });
});
