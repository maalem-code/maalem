<script setup lang="ts">
import type { ReviewCommit, ReviewScope, SessionEvent } from "@maalem/protocol";
import { ChevronLeft, ChevronRight, GitCommitHorizontal } from "@lucide/vue";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { formatTag } from "@/i18n";
import { useMaalem } from "@/stores/maalem";
import { cn } from "@/lib/utils";

/** What the review covers (not on main, one turn, everything) and the commits of the session's branch. */
const props = defineProps<{ scope: ReviewScope; seq?: number; turns: SessionEvent[]; commits: ReviewCommit[] }>();
const { t } = useI18n();
const store = useMaalem();
const SCOPES = ["pending", "turn", "all"] as const;
const index = computed(() => props.turns.findIndex((e) => e.seq === props.seq));
const turn = computed(() => props.turns[index.value]);
const when = computed(() => (turn.value ? new Date(turn.value.ts).toLocaleString(formatTag.value, { dateStyle: "short", timeStyle: "short" }) : ""));
const go = (i: number) => store.setReviewScope({ scope: "turn", seq: props.turns[i]?.seq });
const showCommits = ref(false);
const pending = computed(() => props.commits.filter((c) => !c.onMain).length);
</script>

<template>
  <div class="border-b px-4 py-2 text-xs">
    <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
      <div role="group" :aria-label="t('reviewScope.label')" class="flex overflow-hidden rounded-md border">
        <button v-for="s in SCOPES" :key="s" type="button" :aria-pressed="scope === s" :class="cn('px-2.5 py-1 hover:bg-accent', scope === s ? 'bg-accent text-foreground' : 'text-muted-foreground')" @click="store.setReviewScope({ scope: s })">{{ t(`reviewScope.${s}`) }}</button>
      </div>
      <div v-if="scope === 'turn' && turn" class="flex items-center gap-1 text-muted-foreground">
        <button type="button" class="rounded p-0.5 hover:bg-accent disabled:opacity-30" :disabled="index <= 0" :title="t('reviewScope.prev')" @click="go(index - 1)"><ChevronLeft class="size-4" /></button>
        <span class="tabular-nums">{{ t("reviewScope.turnNo", { n: index + 1, total: turns.length }) }} · {{ when }}</span>
        <span v-if="(turn.data as { outside?: boolean }).outside">({{ t("reviewScope.outsideShort") }})</span>
        <button type="button" class="rounded p-0.5 hover:bg-accent disabled:opacity-30" :disabled="index >= turns.length - 1" :title="t('reviewScope.next')" @click="go(index + 1)"><ChevronRight class="size-4" /></button>
      </div>
      <button v-if="commits.length" type="button" class="ml-auto flex items-center gap-1.5 text-muted-foreground hover:text-foreground" :aria-expanded="showCommits" @click="showCommits = !showCommits">
        <GitCommitHorizontal class="size-4" /> {{ t("reviewScope.commits", { count: commits.length }) }}
        <span v-if="pending < commits.length">· {{ t("reviewScope.notOnMain", { count: pending }) }}</span>
        <ChevronRight class="size-3.5 transition-transform" :class="showCommits && 'rotate-90'" />
      </button>
    </div>
    <ul v-if="showCommits && commits.length" class="mt-2 max-h-56 overflow-auto">
      <li v-for="c in commits" :key="c.mount + c.hash" class="flex items-center gap-2 py-0.5" :class="c.onMain && 'text-muted-foreground'">
        <span class="shrink-0 font-mono text-muted-foreground">{{ c.hash.slice(0, 7) }}</span>
        <span class="min-w-0 truncate">{{ c.subject }}</span>
        <span v-if="c.onMain" class="shrink-0 rounded border px-1 text-[0.625rem]">{{ t("reviewScope.onMain") }}</span>
        <span class="ml-auto shrink-0 tabular-nums text-muted-foreground">{{ new Date(c.at).toLocaleDateString(formatTag) }}</span>
      </li>
    </ul>
  </div>
</template>
