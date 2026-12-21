import type { ClientMessage, ContractVersion, DeliveryItem, HandoffInfo, TaskInfo, WorkspaceInfo } from "@maalem/protocol";
import { computed, ref, type ComputedRef } from "vue";

/**
 * Tasks and what coordinates the sessions working on one: the shared contract, the proposals between sessions (handoffs) and
 * the delivery of their branches. The server messages for these arrive through the `set*` functions.
 */
export function createTasks(d: { send: (m: ClientMessage) => void; workspace: ComputedRef<WorkspaceInfo | undefined> }) {
  const { send, workspace } = d;
  const tasks = ref<TaskInfo[]>([]);
  const handoffs = ref<HandoffInfo[]>([]);
  const delivery = ref<Record<string, DeliveryItem[]>>({});
  const contracts = ref<Record<string, ContractVersion[]>>({});
  const wsTasks = computed(() => tasks.value.filter((t) => t.workspaceId === workspace.value?.id));
  const taskOf = (taskId?: string) => tasks.value.find((t) => t.id === taskId);
  const createTask = (title: string, description: string, repoIds: string[]) => send({ t: "task_create", title, description, repoIds, workspaceId: workspace.value?.id });
  const updateTask = (id: string, patch: { title?: string; description?: string; status?: "open" | "done"; repoIds?: string[] }) => send({ t: "task_update", id, ...patch });
  const deleteTask = (id: string) => send({ t: "task_delete", id });
  const setSessionTask = (session: string, taskId: string | null) => send({ t: "session_task", session, taskId });
  const setTaskOrder = (taskId: string, order: string[]) => send({ t: "task_order", taskId, order });
  const pendingHandoffs = computed(() => handoffs.value.filter((h) => h.status === "pending"));
  const decideHandoff = (id: string, decision: "approve" | "reject", o: { text?: string; reason?: string } = {}) => send({ t: "handoff_decide", id, decision, ...o });
  const saveContract = (taskId: string, content: string, summary: string, notify: boolean) => send({ t: "contract_save", taskId, content, summary: summary || undefined, notify });
  const inspectDelivery = (taskId: string) => send({ t: "delivery_inspect", taskId });
  const deliver = (m: Extract<ClientMessage, { t: `delivery_${string}` }>) => send(m);
  return {
    tasks, handoffs, delivery, contracts, wsTasks, taskOf, createTask, updateTask, deleteTask, setSessionTask, setTaskOrder, pendingHandoffs, decideHandoff, saveContract, inspectDelivery, deliver,
    setTasks: (list: TaskInfo[]) => (tasks.value = list),
    setHandoffs: (list: HandoffInfo[]) => (handoffs.value = list),
    setDelivery: (taskId: string, items: DeliveryItem[]) => (delivery.value[taskId] = items),
    setContract: (taskId: string, versions: ContractVersion[]) => (contracts.value[taskId] = versions),
  };
}
