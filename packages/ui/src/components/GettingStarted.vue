<script setup lang="ts">
import { BookOpen, Check, Circle, Eye, FolderTree, GitCompareArrows, History, Keyboard, MessagesSquare, ShieldQuestion } from "@lucide/vue";
import { computed, ref } from "vue";
import NewSessionForm from "./NewSessionForm.vue";
import { Button } from "@/components/ui/button";
import { hasTestedAgent, nextStep, stepsOf, wizardOpen } from "@/lib/onboarding";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";
import { useI18n } from "vue-i18n";

/** The first-steps checklist (what is done, what is next) and the few ideas that make Maalem make sense. Used at the end of the wizard and as the help page. */
const props = defineProps<{ embedded?: boolean }>();
const emit = defineEmits<{ done: [] }>();
const store = useMaalem();
const { t } = useI18n();
const progress = computed(() => ({ agentTested: hasTestedAgent.value, workspace: store.workspaces.length > 0, repo: store.wsRepos.length > 0, session: store.wsSessions.length > 0 }));
const steps = computed(() => stepsOf(progress.value));
const next = computed(() => nextStep(progress.value));
const creating = ref(false);
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? "⌘" : "Ctrl+";

const TIPS = computed(() => [
  { icon: GitCompareArrows, title: t("gettingStarted.tipWorktreeTitle"), text: t("gettingStarted.tipWorktree") },
  { icon: MessagesSquare, title: t("gettingStarted.tipViewsTitle"), text: t("gettingStarted.tipViews") },
  { icon: ShieldQuestion, title: t("gettingStarted.tipControlTitle"), text: t("gettingStarted.tipControl") },
  { icon: Eye, title: t("gettingStarted.tipReviewTitle"), text: t("gettingStarted.tipReview") },
  { icon: FolderTree, title: t("gettingStarted.tipSearchTitle"), text: t("gettingStarted.tipSearch") },
  { icon: Keyboard, title: t("gettingStarted.tipShortcutsTitle"), text: t("gettingStarted.tipShortcuts", { mod }) },
]);
const finish = () => {
  wizardOpen.value = false;
  store.view = { kind: "session" };
  emit("done");
};
</script>

<template>
  <div :class="cn('flex w-full flex-col gap-6', props.embedded && 'mx-auto max-w-2xl')">
    <header v-if="props.embedded" class="flex items-center gap-2">
      <BookOpen class="size-5 text-muted-foreground" />
      <h2 class="text-xl font-semibold">{{ t("gettingStarted.title") }}</h2>
    </header>

    <ol class="flex flex-col gap-1" :aria-label="t('gettingStarted.steps')">
      <li v-for="s in steps" :key="s.id" :class="cn('flex items-center gap-3 rounded-md border px-3 py-2 text-sm', next?.id === s.id && 'border-primary/60 bg-primary/5')">
        <Check v-if="s.done" class="size-4 shrink-0 text-emerald-400" :aria-label="t('gettingStarted.done')" />
        <Circle v-else class="size-4 shrink-0 text-muted-foreground" :aria-label="t('gettingStarted.todo')" />
        <span :class="cn(s.done && 'text-muted-foreground line-through')">{{ s.label }}</span>
        <Button v-if="next?.id === s.id && s.id === 'session'" size="sm" class="ml-auto" @click="creating = !creating">{{ t("gettingStarted.createSession") }}</Button>
        <Button v-else-if="next?.id === s.id && !props.embedded && store.isAdmin" size="sm" variant="outline" class="ml-auto" @click="wizardOpen = true">{{ t("gettingStarted.continue") }}</Button>
      </li>
    </ol>

    <button v-if="!props.embedded && store.isAdmin && store.withHistory.length" type="button" class="flex items-center gap-3 rounded-md border px-3 py-2 text-left text-sm hover:bg-accent/40" @click="store.view = { kind: 'history' }"><History class="size-4 shrink-0 text-muted-foreground" /> {{ t("recover.link") }}</button>

    <NewSessionForm v-if="creating && store.workspace" class="rounded-md border" @created="((creating = false), finish())" />
    <p v-else-if="creating" class="text-sm text-muted-foreground">{{ t("gettingStarted.createWorkspaceFirst") }}</p>

    <section class="grid gap-3 sm:grid-cols-2" :aria-label="t('gettingStarted.know')">
      <article v-for="tip in TIPS" :key="tip.title" class="rounded-lg border p-3">
        <h3 class="mb-1 flex items-center gap-2 text-sm font-medium"><component :is="tip.icon" class="size-4 text-muted-foreground" />{{ tip.title }}</h3>
        <p class="text-[0.8125rem] leading-relaxed text-muted-foreground">{{ tip.text }}</p>
      </article>
    </section>

    <footer v-if="props.embedded" class="flex justify-end">
      <Button @click="finish">{{ t("gettingStarted.finish") }}</Button>
    </footer>
  </div>
</template>
