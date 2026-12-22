<script setup lang="ts">
import { Check, FileText, Globe, Pencil, ShieldQuestion, Terminal, Wrench, X } from "@lucide/vue";
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { TranscriptItem } from "@/lib/transcript";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { compactDiff, relativize } from "@/lib/toolview";
import { useMaalem } from "@/stores/maalem";

type Perm = Extract<TranscriptItem, { kind: "permission" }>;
const props = defineProps<{ item: Perm }>();
const store = useMaalem();
const { t } = useI18n();

const input = computed(() => (props.item.rawInput && typeof props.item.rawInput === "object" ? (props.item.rawInput as Record<string, unknown>) : {}));
const roots = computed(() => [store.selected?.cwd ?? "", ...(store.selected?.mounts.map((m) => m.worktree) ?? [])]);
const kind = computed(() => props.item.toolKind ?? "other");
const KINDS = ["execute", "edit", "delete", "move", "read", "search", "fetch"];
const what = computed(() => t(`permission.what.${KINDS.includes(kind.value) ? kind.value : "other"}`));
const icon = computed(() => ({ execute: Terminal, edit: Pencil, delete: Pencil, move: Pencil, read: FileText, search: FileText, fetch: Globe })[kind.value] ?? Wrench);

const command = computed(() => (typeof input.value.command === "string" ? input.value.command : ""));
const file = computed(() => {
  const p = props.item.diffs[0]?.path ?? input.value.file_path ?? input.value.path;
  return typeof p === "string" ? relativize(p, roots.value) : "";
});
// what the edit would change: a diff the agent sent, or old/new strings, or a whole new file
const changes = computed(() => {
  const ds = props.item.diffs.length
    ? props.item.diffs
    : typeof input.value.new_string === "string"
      ? [{ path: file.value, oldText: String(input.value.old_string ?? ""), newText: String(input.value.new_string) }]
      : typeof input.value.content === "string"
        ? [{ path: file.value, oldText: "", newText: input.value.content }]
        : [];
  return ds.map((d) => ({ path: relativize(d.path, roots.value), rows: compactDiff(d.oldText, d.newText), created: d.oldText === "" }));
});
const detail = computed(() => (command.value || changes.value.length ? "" : props.item.rawInput ? JSON.stringify(props.item.rawInput, null, 2) : ""));
const reason = computed(() => (typeof input.value.description === "string" ? input.value.description : ""));

const isAllow = (k: string) => k.startsWith("allow");
const label = (o: { kind: string; name: string }) => (o.kind === "allow_once" ? t("permission.allowOnce") : o.kind === "reject_once" ? t("permission.rejectOnce") : o.kind === "allow_always" ? t("permission.allowAlways") : o.kind === "reject_always" ? t("permission.rejectAlways") : o.name);
// the main choice first, "always" variants and refusals after
const ordered = computed(() => [...props.item.options].sort((a, b) => ["allow_once", "allow_always", "reject_once", "reject_always"].indexOf(a.kind) - ["allow_once", "allow_always", "reject_once", "reject_always"].indexOf(b.kind)));
const outcome = computed(() => {
  const o = props.item.options.find((x) => x.optionId === props.item.chosen);
  return o ? (isAllow(o.kind) ? "allowed" : "denied") : "cancelled";
});
</script>

<template>
  <!-- decided: one quiet line -->
  <div v-if="item.resolved" class="flex items-center gap-2 px-1.5 text-[0.8125rem] text-muted-foreground">
    <Check v-if="outcome === 'allowed'" class="size-3.5 text-emerald-400" />
    <X v-else class="size-3.5 text-red-400" />
    <span>{{ t(outcome === "allowed" ? "permission.allowed" : outcome === "denied" ? "permission.denied" : "permission.cancelled") }}</span>
    <span class="min-w-0 flex-1 truncate font-mono text-xs">{{ command || file || item.title }}</span>
    <span v-if="item.reason" class="shrink-0 text-xs">({{ item.reason }})</span>
  </div>

  <!-- waiting for the human -->
  <div v-else class="max-w-3xl overflow-hidden rounded-lg border border-amber-500/50 bg-amber-500/5">
    <div class="flex items-center gap-2 px-3 pt-2 text-[0.8125rem]">
      <ShieldQuestion class="size-4 shrink-0 text-amber-400" />
      <span>{{ t("permission.asks") }} <strong class="font-medium">{{ what }}</strong></span>
    </div>
    <div class="flex flex-col gap-1.5 px-3 py-2">
      <p v-if="reason" class="text-xs text-muted-foreground">{{ reason }}</p>
      <div v-if="command" class="flex gap-2 overflow-x-auto rounded-md border bg-background/60 px-3 py-2 font-mono text-xs whitespace-pre"><component :is="icon" class="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />{{ command }}</div>
      <div v-for="d in changes" :key="d.path" class="overflow-hidden rounded-md border bg-background/60 font-mono text-xs">
        <div class="border-b px-3 py-1 text-muted-foreground">{{ d.path }}<span v-if="d.created" class="ml-2 text-emerald-400">{{ t("toolRow.newFile") }}</span></div>
        <div class="max-h-64 overflow-auto py-1">
          <template v-for="(r, i) in d.rows" :key="i">
            <div v-if="r.type === 'gap'" class="px-3 text-muted-foreground/60">⋯</div>
            <div v-else :class="cn('flex whitespace-pre px-3', r.type === 'add' && 'bg-emerald-500/15 text-emerald-200', r.type === 'del' && 'bg-red-500/15 text-red-200')">
              <span class="w-4 shrink-0 select-none text-muted-foreground/70">{{ r.type === "add" ? "+" : r.type === "del" ? "−" : " " }}</span>{{ r.text }}
            </div>
          </template>
        </div>
      </div>
      <p v-if="!command && !changes.length && file" class="font-mono text-xs">{{ file }}</p>
      <pre v-if="detail" class="max-h-48 overflow-auto rounded-md border bg-background/60 px-3 py-2 font-mono text-xs text-muted-foreground">{{ detail }}</pre>
      <p v-if="!command && !changes.length && !file && !detail" class="font-mono text-xs">{{ item.title }}</p>
    </div>
    <div class="flex flex-wrap items-center gap-1.5 border-t border-amber-500/20 bg-amber-500/5 px-3 py-1.5">
      <Button
        v-for="o in ordered"
        :key="o.optionId"
        size="sm"
        :variant="o.kind === 'allow_once' ? 'default' : isAllow(o.kind) ? 'secondary' : 'outline'"
        :title="o.name"
        @click="store.decide(item.id, o.optionId)"
      >
        {{ label(o) }}
      </Button>
      <Button size="sm" variant="ghost" class="ml-auto text-muted-foreground" @click="store.decide(item.id, null)">{{ t("common.cancel") }}</Button>
    </div>
    <p v-for="o in item.options.filter((x) => x.kind === 'allow_always' || x.kind === 'reject_always')" :key="o.optionId" class="border-t border-amber-500/10 px-3 py-1 text-[0.6875rem] text-muted-foreground">
      {{ t("permission.optionNote", { label: label(o), name: o.name }) }}
    </p>
  </div>
</template>
