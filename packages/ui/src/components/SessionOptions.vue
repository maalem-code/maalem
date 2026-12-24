<script setup lang="ts">
import { canUseMode, isUnattendedMode } from "@maalem/protocol";
import { Hand, ListChecks, Pencil, ShieldOff, Sparkles } from "@lucide/vue";
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import ModelMenu from "./ModelMenu.vue";
import PopupSelect, { type PopupItem } from "./PopupSelect.vue";
import { choiceLabel, optionLabel, optionOf, withPending, type ConfigOption } from "@/lib/sessionmeta";
import { useMaalem } from "@/stores/maalem";

/** `left`: model, effort and the other settings. `right`: the permission mode. */
const props = defineProps<{ part: "left" | "right" }>();
const store = useMaalem();
const { t } = useI18n();
const busy = computed(() => store.selected?.state === "working" || store.selected?.state === "waiting-approval");
const mode = computed(() => optionOf({ ...store.meta, options: withPending(store.meta.options, store.selected?.pendingConfig) }, "mode"));
const waiting = computed(() => !!mode.value && mode.value.id in (store.selected?.pendingConfig ?? {}));
const hint = (o: ConfigOption) => (busy.value ? t("sessionOptions.busyHint", { label: optionLabel(o) }) : optionLabel(o));

const MODE_ICONS: Record<string, typeof Hand> = { default: Hand, acceptEdits: Pencil, plan: ListChecks, auto: Sparkles, bypassPermissions: ShieldOff };
// "stop asking" modes are for admins: the daemon refuses them to anyone else
const modeItems = computed<PopupItem[]>(() =>
  (mode.value?.options ?? [])
    .filter((c) => canUseMode(c.value, store.isAdmin))
    .map((c) => ({ value: c.value, label: choiceLabel("mode", c), description: c.value in MODE_ICONS ? t(`sessionOptions.mode.${c.value}`) : c.description, icon: MODE_ICONS[c.value] ?? Hand })),
);
const risky = computed(() => isUnattendedMode(mode.value?.currentValue));
/** Maj+Tab in the composer: next permission mode. */
defineExpose({
  cycleMode() {
    const m = mode.value;
    if (!m || !modeItems.value.length) return;
    const i = modeItems.value.findIndex((x) => x.value === String(m.currentValue));
    store.setConfig(m.id, modeItems.value[(i + 1) % modeItems.value.length]!.value);
  },
});
</script>

<template>
  <ModelMenu v-if="props.part === 'left'" />
  <span v-if="props.part === 'right' && waiting" class="text-[0.6875rem] text-muted-foreground">{{ t("sessionOptions.nextTurn") }}</span>
  <PopupSelect
    v-if="props.part === 'right' && mode"
    :model-value="String(mode.currentValue)"
    :items="modeItems"
    :title="hint(mode)"
    :hint="t('sessionOptions.cycleHint')"
    align="right"
    :class="risky ? 'text-amber-300' : 'text-muted-foreground'"
    @update:model-value="store.setConfig(mode.id, $event)"
  />
</template>
