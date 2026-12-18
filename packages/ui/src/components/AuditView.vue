<script setup lang="ts">
import { auditMarkdown, foldAudit, type AuditCategory } from "@maalem/protocol";
import { ArrowLeft, Copy, Download } from "@lucide/vue";
import { computed } from "vue";
import { toast } from "vue-sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

const store = useMaalem();
const scope = computed(() => (store.view.kind === "audit" ? store.view.scope : { session: store.selectedId ?? "" }));
const sessions = computed(() => ("task" in scope.value ? store.sessions.filter((s) => s.taskId === (scope.value as { task: string }).task) : store.sessions.filter((s) => s.id === (scope.value as { session: string }).session)));
const heading = computed(() => ("task" in scope.value ? `Tâche « ${store.taskOf((scope.value as { task: string }).task)?.title ?? ""} »` : `Session « ${sessions.value[0]?.title ?? ""} »`));
const sections = computed(() => sessions.value.map((s) => ({ title: s.title, entries: foldAudit(store.events[s.id] ?? [], (id) => store.userName(id)) })));
const markdown = computed(() => auditMarkdown(heading.value, sections.value));

const DOT: Record<AuditCategory, string> = { prompt: "bg-sky-400", approval: "bg-amber-400", review: "bg-violet-400", check: "bg-emerald-400", delivery: "bg-pink-400", coordination: "bg-cyan-400", agent: "bg-muted-foreground" };
const when = (ts: number) => new Date(ts).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "medium" });

function download() {
  const url = URL.createObjectURL(new Blob([markdown.value], { type: "text/markdown;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: `historique-${heading.value.replace(/[^\p{L}\p{N}]+/gu, "-").toLowerCase().replace(/^-|-$/g, "")}.md` });
  a.click();
  URL.revokeObjectURL(url);
}
const copy = () => navigator.clipboard.writeText(markdown.value).then(() => toast.success("Historique copié"), () => toast.error("Copie impossible"));
const back = () => (store.view = "task" in scope.value ? { kind: "task", id: (scope.value as { task: string }).task } : { kind: "session" });
</script>

<template>
  <div class="h-full overflow-y-auto p-6">
    <div class="mx-auto flex max-w-3xl flex-col gap-4">
      <div class="flex items-center gap-2">
        <Button size="sm" variant="ghost" @click="back"><ArrowLeft class="size-4" /></Button>
        <h2 class="min-w-0 flex-1 truncate text-lg font-semibold">Historique · {{ heading }}</h2>
        <Button size="sm" variant="outline" @click="copy"><Copy class="size-4" /> Copier</Button>
        <Button size="sm" variant="outline" @click="download"><Download class="size-4" /> Exporter (.md)</Button>
      </div>
      <p class="text-xs text-muted-foreground">Qui a demandé, autorisé, commenté, vérifié et livré quoi, dans l'ordre. Tout vient du journal de la session ; les actions de l'agent sont résumées à la fin de chaque tour.</p>
      <section v-for="s in sections" :key="s.title" class="rounded-lg border">
        <h3 v-if="sections.length > 1" class="border-b px-3 py-2 text-sm font-medium">{{ s.title }}</h3>
        <p v-if="!s.entries.length" class="px-3 py-3 text-sm text-muted-foreground">Aucun événement.</p>
        <ol v-else class="divide-y">
          <li v-for="e in s.entries" :key="e.seq" class="flex gap-2 px-3 py-1.5 text-[13px]">
            <span :class="cn('mt-1.5 size-1.5 shrink-0 rounded-full', DOT[e.category])" />
            <div class="min-w-0 flex-1">
              <div class="flex items-baseline gap-2"><span>{{ e.text }}</span><time class="ml-auto shrink-0 text-[11px] text-muted-foreground">{{ when(e.ts) }}</time></div>
              <p v-if="e.detail" class="line-clamp-3 whitespace-pre-wrap text-xs text-muted-foreground">{{ e.detail }}</p>
            </div>
          </li>
        </ol>
      </section>
    </div>
  </div>
</template>
