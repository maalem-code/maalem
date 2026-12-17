<script setup lang="ts">
import { Hand, ListChecks, Pencil, ShieldOff, Sparkles } from "@lucide/vue";
import { computed } from "vue";
import ModelMenu from "./ModelMenu.vue";
import PopupSelect, { type PopupItem } from "./PopupSelect.vue";
import { choiceLabel, optionLabel, optionOf, type ConfigOption } from "@/lib/sessionmeta";
import { useMaalem } from "@/stores/maalem";

/** `left`: model, effort and the other settings. `right`: the permission mode. */
const props = defineProps<{ part: "left" | "right" }>();
const store = useMaalem();
const busy = computed(() => store.selected?.state === "working" || store.selected?.state === "waiting-approval");
const mode = computed(() => optionOf(store.meta, "mode"));
const hint = (o: ConfigOption) => `${optionLabel(o)}${busy.value ? " (modifiable entre deux tours)" : ""}`;

const MODE_INFO: Record<string, { icon: typeof Hand; description: string }> = {
  default: { icon: Hand, description: "Demande avant les modifications et la plupart des commandes" },
  acceptEdits: { icon: Pencil, description: "Modifie et supprime les fichiers du projet sans demander" },
  plan: { icon: ListChecks, description: "Explore et présente un plan avant de modifier" },
  auto: { icon: Sparkles, description: "Exécute ce qu'il juge sûr, bloque le reste, demande rarement" },
  bypassPermissions: { icon: ShieldOff, description: "Ne demande jamais : à réserver aux environnements jetables" },
};
// "stop asking" modes are for admins: the daemon refuses them to anyone else
const modeItems = computed<PopupItem[]>(() =>
  (mode.value?.options ?? [])
    .filter((c) => store.isAdmin || !["auto", "bypassPermissions"].includes(c.value))
    .map((c) => ({ value: c.value, label: choiceLabel("mode", c), description: MODE_INFO[c.value]?.description ?? c.description, icon: MODE_INFO[c.value]?.icon ?? Hand })),
);
const risky = computed(() => ["auto", "bypassPermissions"].includes(String(mode.value?.currentValue)));
/** Maj+Tab in the composer: next permission mode. */
defineExpose({
  cycleMode() {
    const m = mode.value;
    if (!m || busy.value || !modeItems.value.length) return;
    const i = modeItems.value.findIndex((x) => x.value === String(m.currentValue));
    store.setConfig(m.id, modeItems.value[(i + 1) % modeItems.value.length]!.value);
  },
});
</script>

<template>
  <ModelMenu v-if="props.part === 'left'" />
  <PopupSelect
    v-else-if="mode"
    :model-value="String(mode.currentValue)"
    :items="modeItems"
    :title="hint(mode)"
    hint="Maj + Tab pour changer"
    align="right"
    :disabled="busy"
    :class="risky ? 'text-amber-300' : 'text-muted-foreground'"
    @update:model-value="store.setConfig(mode.id, $event)"
  />
</template>
