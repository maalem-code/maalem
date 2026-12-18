<script setup lang="ts">
import { BellRing, Check, Copy, ExternalLink, GitBranch, ListChecks, Pencil, Play, Plus, Square } from "@lucide/vue";
import { computed, ref } from "vue";
import NewSessionForm from "./NewSessionForm.vue";
import StateBadge from "./StateBadge.vue";
import { ATTENTION_LABEL } from "@/lib/attention";
import { copyText, openMenu } from "@/lib/contextmenu";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

/** What needs the human first, then every session of the workspace, and the form to start one. */
const emit = defineEmits<{ picked: [id: string] }>();
const store = useMaalem();
const newSession = ref(false);
// reviewer sessions (reviewOf) are reached from the diff; they stay out of the list unless asked
const showReviewers = ref(false);
const reviewerCount = computed(() => store.wsSessions.filter((s) => s.reviewOf).length);
const listed = computed(() => (showReviewers.value ? store.wsSessions : store.wsSessions.filter((s) => !s.reviewOf)));
function pick(id: string) {
  store.select(id);
  emit("picked", id);
}
function sessionMenu(e: MouseEvent, s: (typeof store.wsSessions)[number]) {
  openMenu(e, [
    { label: "Ouvrir", icon: ExternalLink, action: () => pick(s.id) },
    s.resumable && { label: "Reprendre", icon: Play, action: () => (store.select(s.id), store.resume()) },
    (s.state === "working" || s.state === "waiting-approval") && { label: "Interrompre", icon: Square, action: () => (store.select(s.id), store.cancel()) },
    { separator: true },
    s.mounts[0] && { label: "Copier le nom de la branche", icon: GitBranch, action: () => copyText(s.mounts[0]!.branch, "Branche copiée") },
    { label: "Copier le chemin du worktree", icon: Copy, action: () => copyText(s.cwd, "Chemin copié") },
    { label: "Renommer", icon: Pencil, action: () => (store.select(s.id), (store.renaming = s.id), emit("picked", s.id)) },
    { label: "Copier le titre", icon: Copy, action: () => copyText(s.title, "Titre copié") },
  ]);
}
</script>

<template>
  <div class="flex min-h-0 flex-col">
    <section v-if="store.attention.length" class="shrink-0 border-b bg-amber-500/5" aria-label="À traiter">
      <div class="flex items-center gap-1.5 px-3 pb-0.5 pt-1.5 text-[11px] uppercase tracking-wide text-amber-300">
        <BellRing class="size-3.5" /> À traiter <span class="tabular-nums">{{ store.attention.length }}</span>
      </div>
      <button v-for="i in store.attention" :key="i.sessionId" type="button" class="flex min-h-8 w-full items-center gap-2 px-3 py-1 text-left text-[12px] hover:bg-accent/50" @click="pick(i.sessionId)">
        <span :class="cn('size-1.5 shrink-0 rounded-full', i.kind === 'approval' && 'bg-amber-400', i.kind === 'error' && 'bg-red-400', i.kind === 'handoff' && 'bg-sky-400', i.kind === 'done' && 'bg-emerald-400')" />
        <span class="min-w-0 flex-1 truncate">{{ i.title }}</span>
        <span class="shrink-0 text-[11px] text-muted-foreground">{{ i.count > 1 ? `${i.count} · ` : "" }}{{ ATTENTION_LABEL[i.kind] }}</span>
      </button>
    </section>
    <div class="flex items-center gap-1 px-3 pb-1 pt-1.5 text-[11px] uppercase tracking-wide text-muted-foreground">
      Sessions <span class="tabular-nums">{{ listed.length }}</span>
      <button v-if="reviewerCount" type="button" :class="cn('ml-1 rounded px-1 text-[10px] normal-case hover:bg-accent', showReviewers && 'bg-accent')" :title="showReviewers ? 'Masquer les sessions de relecture' : 'Afficher les sessions de relecture'" @click="showReviewers = !showReviewers">{{ reviewerCount }} relecture{{ reviewerCount > 1 ? "s" : "" }}</button>
      <button type="button" :class="cn('ml-auto rounded p-0.5 hover:bg-accent', newSession && 'bg-accent')" title="Nouvelle session" aria-label="Nouvelle session" @click="newSession = !newSession"><Plus class="size-3.5" /></button>
    </div>
    <NewSessionForm v-if="newSession" class="max-h-[60%] shrink-0 overflow-y-auto border-y" @created="newSession = false" />
    <div class="min-h-0 flex-1 overflow-y-auto">
      <p v-if="!listed.length && !newSession" class="px-3 py-2 text-xs text-muted-foreground">Aucune session. <button type="button" class="underline" @click="newSession = true">En créer une</button></p>
      <button
        v-for="s in listed"
        :key="s.id"
        type="button"
        :class="cn('flex w-full items-start gap-2 px-3 py-1.5 text-left transition-colors hover:bg-accent/50', s.id === store.selectedId && store.view.kind === 'session' && 'bg-accent')"
        @click="pick(s.id)"
        @contextmenu="sessionMenu($event, s)"
      >
        <StateBadge :state="s.state" class="mt-0.5" />
        <span class="min-w-0 flex-1">
          <span class="block truncate text-[13px]">{{ s.title }}</span>
          <span class="flex items-center gap-1 text-[11px] text-muted-foreground">
            <span class="truncate font-mono">{{ s.mounts.map((m) => m.name).join(" + ") }}</span>
            <template v-if="s.taskId && store.taskOf(s.taskId)"><ListChecks class="ml-1 size-3 shrink-0" /><span class="truncate">{{ store.taskOf(s.taskId)!.title }}</span></template>
          </span>
          <span v-if="s.inboxPending" class="block text-[11px] text-sky-300">{{ s.inboxPending }} message(s) d'une autre session</span>
        </span>
        <Check v-if="s.id === store.selectedId && store.view.kind === 'session'" class="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
      </button>
    </div>
  </div>
</template>
