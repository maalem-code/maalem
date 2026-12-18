<script setup lang="ts">
import { History, ShieldQuestion } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import HandoffCard from "./HandoffCard.vue";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useMaalem } from "@/stores/maalem";

const props = defineProps<{ taskId: string }>();
const { t } = useI18n();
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
const authorOf = (a: string) => (a === "human" ? t("coordination.aHuman") : a.startsWith("user:") ? store.userName(a) : store.sessionLabel(a));
const ago = (t: number) => new Date(t).toLocaleString();
</script>

<template>
  <section class="flex flex-col gap-3">
    <h3 class="flex items-center gap-2 text-sm font-medium">
      {{ t("coordination.title") }}
      <span v-if="pending.length" class="flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-xs text-amber-300"><ShieldQuestion class="size-3.5" /> {{ t("coordination.toValidate", { count: pending.length }) }}</span>
    </h3>
    <p class="text-xs text-muted-foreground">{{ t("coordination.help") }}</p>

    <HandoffCard v-for="h in pending" :key="h.id" :handoff="h" />

    <div class="rounded-lg border">
      <div class="flex items-center gap-2 border-b px-3 py-2 text-sm">
        <span class="font-medium">{{ t("coordination.contract") }}</span>
        <span class="text-xs text-muted-foreground">{{ current ? t("coordination.version", { version: current.version, author: authorOf(current.author) }) : t("coordination.noVersion") }}</span>
        <button v-if="versions.length" type="button" class="ml-auto flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground" @click="showHistory = !showHistory">
          <History class="size-3.5" /> {{ t("coordination.history", { count: versions.length }) }}
        </button>
      </div>
      <div class="flex flex-col gap-2 p-3">
        <i18n-t keypath="coordination.contractHelp" tag="p" scope="global" class="text-xs text-muted-foreground"><template #tool><code>contract_get</code></template></i18n-t>
        <Textarea v-model="draft" rows="8" placeholder="Ex. POST /login -> { token: string, expiresAt: number }" class="font-mono text-xs" />
        <div class="flex flex-wrap items-center gap-2">
          <Input v-model="summary" :placeholder="t('coordination.summaryPlaceholder')" class="h-8 max-w-xs text-xs" />
          <label class="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground"><input v-model="notify" type="checkbox" class="accent-primary" /> {{ t("coordination.notify") }}</label>
          <Button size="sm" class="ml-auto" :disabled="!dirty" @click="save">{{ t("coordination.save") }}</Button>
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
      <h4 class="text-xs uppercase tracking-wide text-muted-foreground">{{ t("coordination.recent") }}</h4>
      <HandoffCard v-for="h in decided" :key="h.id" :handoff="h" />
    </div>
  </section>
</template>
