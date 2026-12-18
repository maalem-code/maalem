<script setup lang="ts">
import { BookOpen, Check, Circle, Eye, FolderTree, GitCompareArrows, Keyboard, MessagesSquare, ShieldQuestion } from "@lucide/vue";
import { computed, ref } from "vue";
import NewSessionForm from "./NewSessionForm.vue";
import { Button } from "@/components/ui/button";
import { hasTestedAgent, nextStep, stepsOf, wizardOpen } from "@/lib/onboarding";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

/** The first-steps checklist (what is done, what is next) and the few ideas that make Maalem make sense. Used at the end of the wizard and as the help page. */
const props = defineProps<{ embedded?: boolean }>();
const emit = defineEmits<{ done: [] }>();
const store = useMaalem();
const progress = computed(() => ({ agentTested: hasTestedAgent.value, workspace: store.workspaces.length > 0, repo: store.wsRepos.length > 0, session: store.wsSessions.length > 0 }));
const steps = computed(() => stepsOf(progress.value));
const next = computed(() => nextStep(progress.value));
const creating = ref(false);
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
const mod = isMac ? "⌘" : "Ctrl+";

const TIPS = [
  { icon: GitCompareArrows, title: "Une session, un worktree", text: "Chaque session lance un agent dans sa propre copie du dépôt (un worktree et une branche). Votre copie principale n'est jamais modifiée : vous relisez ce que l'agent a fait avant de le garder." },
  { icon: MessagesSquare, title: "Les vues d'une session", text: "La barre de gauche donne, pour la session choisie : le Transcript (la conversation), l'Explorateur (ses fichiers, les changements en couleur), la Review (le diff, vos commentaires) et l'Aperçu (services, web, API, émulateur)." },
  { icon: ShieldQuestion, title: "Vous gardez la main", text: "L'agent demande l'autorisation avant de modifier un fichier ou de lancer une commande. Une pastille ambre signale ce qui attend votre décision ; la liste « À traiter » les regroupe." },
  { icon: Eye, title: "Relire, puis livrer", text: "Dans la Review, commentez les lignes, renvoyez vos remarques à l'agent, puis livrez : commit, push, pull request. Un autre agent peut aussi relire le diff à votre place." },
  { icon: FolderTree, title: "Chercher dans le code", text: "L'explorateur cherche dans les noms et le contenu des fichiers de la session, avec des filtres inclure / exclure, sans éditer : le code se lit, il ne s'écrit pas ici." },
  { icon: Keyboard, title: "Raccourcis", text: `${mod}B masque le panneau latéral, ${mod}, ouvre les paramètres, ${mod}1 à ${mod}9 ouvrent les icônes de la barre, Tab accepte la suggestion de réponse.` },
];
const finish = () => {
  wizardOpen.value = false;
  store.view = { kind: "session" };
  emit("done");
};
</script>

<template>
  <div :class="cn('mx-auto flex w-full max-w-2xl flex-col gap-6', !props.embedded && 'p-6')">
    <header class="flex items-center gap-2">
      <BookOpen class="size-5 text-muted-foreground" />
      <h2 class="text-xl font-semibold">Premiers pas</h2>
    </header>

    <ol class="flex flex-col gap-1" aria-label="Étapes">
      <li v-for="s in steps" :key="s.id" :class="cn('flex items-center gap-3 rounded-md border px-3 py-2 text-sm', next?.id === s.id && 'border-primary/60 bg-primary/5')">
        <Check v-if="s.done" class="size-4 shrink-0 text-emerald-400" aria-label="Fait" />
        <Circle v-else class="size-4 shrink-0 text-muted-foreground" aria-label="À faire" />
        <span :class="cn(s.done && 'text-muted-foreground line-through')">{{ s.label }}</span>
        <Button v-if="next?.id === s.id && s.id === 'session'" size="sm" class="ml-auto" @click="creating = !creating">Créer la session</Button>
        <Button v-else-if="next?.id === s.id && !props.embedded && store.isAdmin" size="sm" variant="outline" class="ml-auto" @click="wizardOpen = true">Continuer</Button>
      </li>
    </ol>

    <NewSessionForm v-if="creating && store.workspace" class="rounded-md border" @created="((creating = false), finish())" />
    <p v-else-if="creating" class="text-sm text-muted-foreground">Créez d'abord un workspace avec un dépôt.</p>

    <section class="grid gap-3 sm:grid-cols-2" aria-label="À savoir">
      <article v-for="t in TIPS" :key="t.title" class="rounded-lg border p-3">
        <h3 class="mb-1 flex items-center gap-2 text-sm font-medium"><component :is="t.icon" class="size-4 text-muted-foreground" />{{ t.title }}</h3>
        <p class="text-[13px] leading-relaxed text-muted-foreground">{{ t.text }}</p>
      </article>
    </section>

    <footer v-if="props.embedded" class="flex justify-end">
      <Button @click="finish">Terminer</Button>
    </footer>
  </div>
</template>
