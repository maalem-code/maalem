<script setup lang="ts">
import { formatTag } from "@/i18n";
import { auditMarkdown, foldAudit, type AuditCategory, type AuditEntry } from "@maalem/protocol";
import { useI18n } from "vue-i18n";
import { ArrowLeft, Copy, Download } from "@lucide/vue";
import { computed } from "vue";
import { toast } from "vue-sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

const { t } = useI18n();
const store = useMaalem();
const scope = computed(() => (store.view.kind === "audit" ? store.view.scope : { session: store.selectedId ?? "" }));
const sessions = computed(() => ("task" in scope.value ? store.sessions.filter((s) => s.taskId === (scope.value as { task: string }).task) : store.sessions.filter((s) => s.id === (scope.value as { session: string }).session)));
const heading = computed(() => ("task" in scope.value ? t("auditView.task", { title: store.taskOf((scope.value as { task: string }).task)?.title ?? "" }) : t("auditView.session", { title: sessions.value[0]?.title ?? "" })));
const sections = computed(() => sessions.value.map((s) => ({ title: s.title, entries: foldAudit(store.events[s.id] ?? [], (id) => store.userName(id)) })));

/** The sentence of an entry: its `audit.<code>` message filled with its params (and the words some params stand for). */
function sentence(e: AuditEntry): string {
  const p = e.params;
  const params: Record<string, string | number> = {};
  for (const [k, v] of Object.entries(p)) if (typeof v === "string" || typeof v === "number") params[k] = v;
  params.name = e.actor.kind === "user" ? String(p.name ?? "") : t(`audit.actor.${e.actor.kind === "agent" ? "agent" : "system"}`);
  if ("title" in p) params.title = String(p.title || "") || t("audit.anAction");
  if (p.scope === "week" || p.scope === "session") params.scope = t(`audit.scope.${p.scope}`);
  if (typeof p.kind === "string") params.kind = t(`audit.handoffKind.${p.kind}`);
  if (e.code === "check.finished") params.status = t(`audit.status.${String(p.status)}`, String(p.status));
  if (e.code.startsWith("delivery.")) params.mount = p.mount ? ` (${String(p.mount)})` : "";
  if (e.code.startsWith("approval.rule")) params.rule = t("audit.rule", { action: t(`audit.ruleAction.${String(p.action)}`), tool: t(`audit.tool.${String(p.tool)}`), scope: p.scope === "worktree" ? t("audit.ruleScopeWorktree") : "" });
  if (e.code === "turn.endTools") params.tools = Object.entries(p.tools as Record<string, number>).map(([k, n]) => `${n} ${t(`audit.tool.${k}`)}`).join(", ");
  return t(`audit.${e.code}`, params);
}
const markdown = computed(() => auditMarkdown(heading.value, sections.value, { text: sentence, labels: { heading: (title) => t("auditView.mdHeading", { title }), generated: (when) => t("auditView.mdGenerated", { when }), none: t("auditView.empty") } }));

const DOT: Record<AuditCategory, string> = { prompt: "bg-sky-400", approval: "bg-amber-400", review: "bg-violet-400", check: "bg-emerald-400", delivery: "bg-pink-400", coordination: "bg-cyan-400", agent: "bg-muted-foreground" };
const when = (ts: number) => new Date(ts).toLocaleString(formatTag.value, { dateStyle: "short", timeStyle: "medium" });

function download() {
  const url = URL.createObjectURL(new Blob([markdown.value], { type: "text/markdown;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `${t("auditView.file")}-${heading.value.replace(/[^\p{L}\p{N}]+/gu, "-").toLowerCase().replace(/^-|-$/g, "")}.md` });
  a.click();
  URL.revokeObjectURL(url);
}
const copy = () => navigator.clipboard.writeText(markdown.value).then(() => toast.success(t("auditView.copied")), () => toast.error(t("auditView.copyFailed")));
const back = () => (store.view = "task" in scope.value ? { kind: "task", id: (scope.value as { task: string }).task } : { kind: "session" });
</script>

<template>
  <div class="h-full overflow-y-auto p-6">
    <div class="mx-auto flex max-w-3xl flex-col gap-4">
      <div class="flex items-center gap-2">
        <Button size="sm" variant="ghost" @click="back"><ArrowLeft class="size-4" /></Button>
        <h2 class="min-w-0 flex-1 truncate text-lg font-semibold">{{ t("auditView.title", { heading }) }}</h2>
        <Button size="sm" variant="outline" @click="copy"><Copy class="size-4" /> {{ t("auditView.copy") }}</Button>
        <Button size="sm" variant="outline" @click="download"><Download class="size-4" /> {{ t("auditView.export") }}</Button>
      </div>
      <p class="text-xs text-muted-foreground">{{ t("auditView.intro") }}</p>
      <section v-for="s in sections" :key="s.title" class="rounded-lg border">
        <h3 v-if="sections.length > 1" class="border-b px-3 py-2 text-sm font-medium">{{ s.title }}</h3>
        <p v-if="!s.entries.length" class="px-3 py-3 text-sm text-muted-foreground">{{ t("auditView.empty") }}</p>
        <ol v-else class="divide-y">
          <li v-for="e in s.entries" :key="e.seq" class="flex gap-2 px-3 py-1.5 text-[13px]">
            <span :class="cn('mt-1.5 size-1.5 shrink-0 rounded-full', DOT[e.category])" />
            <div class="min-w-0 flex-1">
              <div class="flex items-baseline gap-2"><span>{{ sentence(e) }}</span><time class="ml-auto shrink-0 text-[11px] text-muted-foreground">{{ when(e.ts) }}</time></div>
              <p v-if="e.detail" class="line-clamp-3 whitespace-pre-wrap text-xs text-muted-foreground">{{ e.detail }}</p>
            </div>
          </li>
        </ol>
      </section>
    </div>
  </div>
</template>
