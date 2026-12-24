<script setup lang="ts">
import { Check, ChevronDown } from "@lucide/vue";
import { computed, onBeforeUnmount, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import PillSelect from "./PillSelect.vue";
import { choiceLabel, choiceName, optionLabel, optionOf, withPending, type ConfigOption } from "@/lib/sessionmeta";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

/** One popup for what shapes the answers: model, effort (a slider) and the on/off switches (Ultracode, fast mode…). */
const store = useMaalem();
const { t } = useI18n();
const open = ref(false);
const all = ref(false);
const root = ref<HTMLElement>();
const busy = computed(() => store.selected?.state === "working" || store.selected?.state === "waiting-approval");
const meta = computed(() => ({ ...store.meta, options: withPending(store.meta.options, store.selected?.pendingConfig) }));
const waiting = computed(() => Object.keys(store.selected?.pendingConfig ?? {}).some((id) => id !== "mode"));
const model = computed(() => optionOf(meta.value, "model"));
const effort = computed(() => optionOf(meta.value, "effort"));
const others = computed(() => meta.value.options.filter((o) => !["model", "effort", "mode"].includes(o.id)));
const isSwitch = (o: ConfigOption) => o.type === "boolean" || (o.options.length === 2 && o.options.some((c) => ["on", "off", "true", "false"].includes(c.value)));
const isOn = (o: ConfigOption) => o.currentValue === true || ["on", "true"].includes(String(o.currentValue));
function toggle(o: ConfigOption) {
  if (o.type === "boolean") return store.setConfig(o.id, !isOn(o));
  const next = o.options.find((c) => (isOn(o) ? ["off", "false"] : ["on", "true"]).includes(c.value));
  if (next) store.setConfig(o.id, next.value);
}
// the first few models, as the agent orders them (plus the current one); the rest on demand
const SHOWN = 5;
const shownModels = computed(() => {
  const o = model.value?.options ?? [];
  if (all.value) return o;
  const head = o.slice(0, SHOWN);
  const cur = o.find((c) => c.value === String(model.value?.currentValue));
  return cur && !head.includes(cur) ? [...head, cur] : head;
});
const hiddenCount = computed(() => (model.value?.options.length ?? 0) - shownModels.value.length);
const modelLabel = (c: { value: string; name: string; description?: string }) => (c.value === "default" && c.description ? t("modelMenu.defaultModel", { description: c.description }) : c.name);
const effortIndex = computed(() => Math.max(0, effort.value?.options.findIndex((c) => c.value === String(effort.value!.currentValue)) ?? 0));
const effortName = computed(() => (effort.value ? choiceLabel("effort", effort.value.options[effortIndex.value]!) : ""));
const triggerLabel = computed(() => [model.value && choiceName(model.value), effort.value && effortName.value].filter(Boolean).join(" · "));

const away = (e: MouseEvent) => {
  if (root.value && !root.value.contains(e.target as Node)) open.value = false;
};
watch(open, (o) => (o ? document.addEventListener("mousedown", away) : document.removeEventListener("mousedown", away)));
onBeforeUnmount(() => document.removeEventListener("mousedown", away));
const pickModel = (v: string) => v !== String(model.value?.currentValue) && store.setConfig("model", v);
</script>

<template>
  <div v-if="model || effort || others.length" ref="root" class="relative" @keydown.esc="open = false">
    <button type="button" :title="busy ? t('modelMenu.busyTitle') : t('modelMenu.title')" :aria-expanded="open" :class="cn('inline-flex h-6 max-w-56 items-center gap-1 rounded px-1.5 text-[0.6875rem] text-foreground/80 hover:bg-accent', open && 'bg-accent')" @click="open = !open">
      <span class="truncate">{{ triggerLabel }}</span>
      <span v-if="waiting" class="shrink-0 text-muted-foreground">· {{ t("sessionOptions.nextTurn") }}</span>
      <ChevronDown class="size-2.5 shrink-0 opacity-60" />
    </button>

    <div v-if="open" class="absolute bottom-8 left-0 z-30 max-h-[70vh] w-72 overflow-y-auto rounded-xl border bg-popover p-1.5 text-popover-foreground shadow-xl">
      <template v-if="model">
        <div class="px-2.5 pb-1 pt-1 text-[0.6875rem] text-muted-foreground">{{ t("modelMenu.model") }}</div>
        <button v-for="c in shownModels" :key="c.value" type="button" class="flex w-full items-start gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-accent" @click="pickModel(c.value)">
          <span class="min-w-0 flex-1">
            <span class="block text-[0.8125rem] leading-5">{{ modelLabel(c) }}</span>
            <span v-if="c.description && c.value !== 'default'" class="block text-[0.6875rem] leading-4 text-muted-foreground">{{ c.description }}</span>
          </span>
          <Check v-if="c.value === String(model.currentValue)" class="mt-1 size-3.5 shrink-0" />
        </button>
        <button v-if="hiddenCount > 0 || all" type="button" class="flex w-full items-center gap-1 rounded-lg px-2.5 py-1.5 text-left text-[0.8125rem] text-muted-foreground hover:bg-accent" @click="all = !all">
          {{ all ? t("modelMenu.fewer") : t("modelMenu.more") }}
          <ChevronDown :class="cn('size-3', all && 'rotate-180')" />
        </button>
      </template>

      <div v-if="effort" class="mt-1 border-t px-2.5 pb-1.5 pt-2">
        <div class="mb-2 flex items-center justify-between text-[0.8125rem]">
          <span>{{ t("modelMenu.effort") }}</span>
          <span class="text-xs text-muted-foreground">{{ effortName }}</span>
        </div>
        <div class="relative flex h-4 items-center justify-between rounded-full bg-muted px-1.5">
          <button v-for="(c, i) in effort.options" :key="c.value" type="button" :title="choiceLabel('effort', c)" :aria-label="choiceLabel('effort', c)" class="relative grid size-4 place-items-center" @click="store.setConfig(effort.id, c.value)">
            <span :class="cn('block rounded-full transition-all', i === effortIndex ? 'size-3.5 bg-foreground shadow' : i < effortIndex ? 'size-1.5 bg-foreground/60' : 'size-1.5 bg-foreground/25')" />
          </button>
        </div>
      </div>

      <div v-for="o in others" :key="o.id" class="flex items-center justify-between gap-2 border-t px-2.5 py-2 text-[0.8125rem]" :title="o.description">
        <span>{{ optionLabel(o) }}</span>
        <button v-if="isSwitch(o)" type="button" role="switch" :aria-checked="isOn(o)" :aria-label="optionLabel(o)" :class="cn('relative h-4 w-7 rounded-full transition-colors', isOn(o) ? 'bg-primary' : 'bg-muted')" @click="toggle(o)">
          <span :class="cn('absolute top-0.5 size-3 rounded-full bg-background shadow transition-all', isOn(o) ? 'left-3.5' : 'left-0.5')" />
        </button>
        <PillSelect v-else :model-value="String(o.currentValue)" :options="o.options.map((c) => ({ value: c.value, label: c.name }))" :title="optionLabel(o)" class="border" @update:model-value="store.setConfig(o.id, $event)" />
      </div>
    </div>
  </div>
</template>
