<script setup lang="ts">
import { History, ShieldQuestion } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import HandoffCard from "./HandoffCard.vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useMaalem } from "@/stores/maalem";

const props = defineProps<{ taskId: string }>();
const store = useMaalem();
const mine = computed(() => store.handoffs.filter((h) => h.taskId === props.taskId));
const pending = computed(() => mine.value.filter((h) => h.status === "pending"));
const decided = computed(() => mine.value.filter((h) => h.status !== "pending").slice(-8).reverse());
const versions = computed(() => store.contracts[props.taskId] ?? []);
const current = computed(() => versions.value.at(-1));

const draft = ref("");
const summary = ref("");
const notify = ref(true);
const showHistory = ref(false);
// Follow the latest version unless the human is in the middle of editing it.
watch(
  () => current.value?.version,
  () => {
    draft.value = current.value?.content ?? "";
    summary.value = "";
  },
  { immediate: true },
);
const dirty = computed(() => draft.value !== (current.value?.content ?? ""));
function save() {
  store.saveContract(props.taskId, draft.value, summary.value.trim(), notify.value);
}
const authorOf = (a: string) => (a === "human" ? "un humain" : a.startsWith("user:") ? store.userName(a) : store.sessionLabel(a));
const ago = (t: number) => new Date(t).toLocaleString();
</script>

<template>
  <section class="flex flex-col gap-3">
    <h3 class="flex items-center gap-2 text-sm font-medium">
      Coordination
      <span v-if="pending.length" class="flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-xs text-amber-300"><ShieldQuestion class="size-3.5" /> {{ pending.length }} à valider</span>
    </h3>
    <p class="text-xs text-muted-foreground">
      Les agents d'une tâche peuvent se proposer des messages et des changements du contrat. Rien ne passe d'une session à l'autre sans votre accord, et vous pouvez modifier le texte.
    </p>

    <HandoffCard v-for="h in pending" :key="h.id" :handoff="h" />

    <div class="rounded-lg border">
      <div class="flex items-center gap-2 border-b px-3 py-2 text-sm">
        <span class="font-medium">Contrat partagé</span>
        <span class="text-xs text-muted-foreground">{{ current ? `version ${current.version} · ${authorOf(current.author)}` : "aucune version" }}</span>
        <button v-if="versions.length" type="button" class="ml-auto flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground" @click="showHistory = !showHistory">
          <History class="size-3.5" /> historique ({{ versions.length }})
        </button>
      </div>
      <div class="flex flex-col gap-2 p-3">
        <p class="text-xs text-muted-foreground">
          L'accord entre les sessions : forme de l'API, types, règles à respecter des deux côtés. Les agents le lisent avec <code>contract_get</code>.
        </p>
        <Textarea v-model="draft" rows="8" placeholder="Ex. POST /login -> { token: string, expiresAt: number }" class="font-mono text-xs" />
        <div class="flex flex-wrap items-center gap-2">
          <Input v-model="summary" placeholder="Résumé du changement (optionnel)" class="h-8 max-w-xs text-xs" />
          <label class="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground"><input v-model="notify" type="checkbox" class="accent-primary" /> prévenir les sessions</label>
          <Button size="sm" class="ml-auto" :disabled="!dirty" @click="save">Enregistrer une nouvelle version</Button>
        </div>
        <ul v-if="showHistory" class="flex flex-col gap-1 border-t pt-2 text-xs">
          <li v-for="v in [...versions].reverse()" :key="v.version" class="flex gap-2">
            <span class="font-mono">v{{ v.version }}</span>
            <span class="text-muted-foreground">{{ authorOf(v.author) }} · {{ ago(v.createdAt) }}</span>
            <span class="min-w-0 truncate">{{ v.summary }}</span>
          </li>
        </ul>
      </div>
    </div>

    <div v-if="decided.length" class="flex flex-col gap-2">
      <h4 class="text-xs uppercase tracking-wide text-muted-foreground">Décisions récentes</h4>
      <HandoffCard v-for="h in decided" :key="h.id" :handoff="h" />
    </div>
  </section>
</template>
