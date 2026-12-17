<script setup lang="ts">
import { Check, CircleDashed, Loader2, Wrench, X } from "@lucide/vue";
import { nextTick, ref, watch } from "vue";
import Markdown from "./Markdown.vue";
import PermissionCard from "./PermissionCard.vue";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

const store = useMaalem();
const box = ref<HTMLElement>();

// Follow the agent unless the reader scrolled up.
watch(() => store.transcript.map((i) => i.key + ("text" in i ? i.text.length : "")).join("|"), async () => {
  const el = box.value;
  if (!el) return;
  const stick = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  await nextTick();
  if (stick) el.scrollTop = el.scrollHeight;
});
</script>

<template>
  <div ref="box" class="h-full overflow-y-auto p-6">
    <p v-if="!store.transcript.length" class="text-sm text-muted-foreground">Aucun événement pour l'instant.</p>
    <div class="mx-auto flex max-w-3xl flex-col gap-3">
      <template v-for="item in store.transcript" :key="item.key">
        <div v-if="item.kind === 'user'" class="flex flex-col items-end gap-0.5 self-end">
          <span v-if="item.by" class="text-[11px] text-muted-foreground">{{ store.userName(item.by) }}</span>
          <div class="rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground whitespace-pre-wrap">{{ item.text }}</div>
        </div>
        <Markdown v-else-if="item.kind === 'agent'" :text="item.text" />
        <div v-else-if="item.kind === 'thought'" class="border-l-2 pl-3 text-sm italic text-muted-foreground whitespace-pre-wrap">{{ item.text }}</div>
        <div v-else-if="item.kind === 'tool'" class="flex items-center gap-2 rounded-md border bg-card px-3 py-1.5 text-sm">
          <Wrench class="size-3.5 text-muted-foreground" />
          <Badge variant="secondary" class="font-mono text-[10px]">{{ item.toolKind }}</Badge>
          <span class="min-w-0 flex-1 truncate font-mono text-xs">{{ item.title }}</span>
          <Check v-if="item.status === 'completed'" class="size-4 text-emerald-400" />
          <X v-else-if="item.status === 'failed'" class="size-4 text-red-400" />
          <Loader2 v-else-if="item.status === 'in_progress'" class="size-4 animate-spin text-muted-foreground" />
          <CircleDashed v-else class="size-4 text-muted-foreground" />
        </div>
        <PermissionCard v-else-if="item.kind === 'permission'" :item="item" />
        <ul v-else-if="item.kind === 'plan'" class="rounded-md border p-3 text-sm">
          <li v-for="(e, i) in item.entries" :key="i" :class="cn('flex gap-2', e.status === 'completed' && 'text-muted-foreground line-through')">
            <span class="font-mono text-xs">[{{ e.status }}]</span> {{ e.content }}
          </li>
        </ul>
        <div v-else :class="cn('text-center text-xs text-muted-foreground', item.tone === 'error' && 'text-red-400')">— {{ item.text }} —</div>
      </template>
    </div>
  </div>
</template>
