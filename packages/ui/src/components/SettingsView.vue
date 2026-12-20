<script setup lang="ts">
import { RotateCcw, Search } from "@lucide/vue";
import type { SettingDef, SettingScope, SettingValue, SettingValues } from "@maalem/protocol";
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { Input } from "@/components/ui/input";
import HostedService from "@/components/HostedService.vue";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

/** Settings, VS Code style: one list, three scopes (user, workspace, application), search, reset. */
const store = useMaalem();
const { t, te } = useI18n();
const scope = ref<SettingScope>("user");
const query = ref("");

const TABS: SettingScope[] = ["user", "workspace", "application"];

/** The registry carries French text as its default; messages `settingDefs.<key>.*` and `settingCategories.<slug>` translate it. */
const CATEGORY_SLUG: Record<string, string> = { Apparence: "appearance", Sessions: "sessions", Revue: "review", Coordination: "coordination", "Vérifications": "checks", Budgets: "budgets", "Sécurité": "security", "Mises à jour": "updates", "Aperçu": "preview" };
const tr = (key: string, fallback: string) => (te(key) ? t(key) : fallback);
const labelOf = (d: SettingDef) => tr(`settingDefs.${d.key}.label`, d.label);
const descriptionOf = (d: SettingDef) => tr(`settingDefs.${d.key}.description`, d.description);
const optionOf = (d: SettingDef, o: { value: string; label: string }) => tr(`settingDefs.${d.key}.options.${o.value}`, o.label);
const categoryOf = (c: string) => (CATEGORY_SLUG[c] ? tr(`settingCategories.${CATEGORY_SLUG[c]}`, c) : c);

const values = computed<SettingValues>(() => (scope.value === "user" ? store.settingsUser : scope.value === "application" ? store.settingsApp : (store.workspace ? store.settingsWs[store.workspace.id] : undefined) ?? {}));
const canEdit = computed(() => (scope.value === "user" ? true : store.isAdmin) && (scope.value !== "workspace" || !!store.workspace));
const defs = computed(() => store.settingSchema.filter((d) => d.scopes.includes(scope.value)));
const shown = computed(() => {
  const q = query.value.trim().toLowerCase();
  return defs.value.filter((d) => !q || `${labelOf(d)} ${d.key} ${descriptionOf(d)} ${categoryOf(d.category)}`.toLowerCase().includes(q));
});
const categories = computed(() => [...new Set(shown.value.map((d) => d.category))].map((c) => ({ name: c, items: shown.value.filter((d) => d.category === c) })));

/** What this tab shows: its own value, else what the lower scopes give. */
function shownValue(d: SettingDef): SettingValue {
  const own = values.value[d.key];
  if (own !== undefined) return own;
  if (scope.value !== "application" && d.scopes.includes("application") && store.settingsApp[d.key] !== undefined) return store.settingsApp[d.key]!;
  if (scope.value === "workspace" && d.scopes.includes("user") && store.settingsUser[d.key] !== undefined) return store.settingsUser[d.key]!;
  return d.default;
}
const modified = (d: SettingDef) => values.value[d.key] !== undefined;
/** On the user tab: the workspace overrides it. */
const overridden = (d: SettingDef) => scope.value === "user" && store.workspace && d.scopes.includes("workspace") && store.settingsWs[store.workspace.id]?.[d.key] !== undefined;

function commit(d: SettingDef, raw: unknown) {
  if (!canEdit.value) return;
  let v: SettingValue | null = raw as SettingValue;
  if (d.type === "number") {
    v = Number(raw);
    if (!Number.isFinite(v)) return;
  }
  if (v === d.default && values.value[d.key] === undefined) return;
  store.setSetting(scope.value, d.key, v);
}
const reset = (d: SettingDef) => store.setSetting(scope.value, d.key, null);
</script>

<template>
  <div class="h-full overflow-y-auto">
    <div class="mx-auto flex max-w-3xl flex-col gap-4 p-6">
      <div>
        <h2 class="text-lg font-semibold tracking-tight">{{ t("settingsView.title") }}</h2>
        <p class="text-sm text-muted-foreground">{{ t("settingsView.intro") }}</p>
      </div>

      <div class="flex flex-wrap items-center gap-2 border-b">
        <button v-for="id in TABS" :key="id" type="button" :class="cn('-mb-px border-b-2 px-3 py-1.5 text-sm', scope === id ? 'border-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground')" @click="scope = id">
          {{ t(`settingsView.tabs.${id}.label`) }}<span v-if="id === 'workspace' && store.workspace" class="ml-1 text-xs text-muted-foreground">· {{ store.workspace.name }}</span>
        </button>
        <div class="relative ml-auto mb-1 w-56">
          <Search class="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input v-model="query" class="h-8 pl-7 text-sm" :placeholder="t('settingsView.search')" />
        </div>
      </div>
      <p class="-mt-2 text-xs text-muted-foreground">{{ t(`settingsView.tabs.${scope}.hint`) }}</p>
      <p v-if="scope === 'workspace' && !store.workspace" class="rounded border border-dashed p-3 text-xs text-muted-foreground">{{ t("settingsView.openWorkspace") }}</p>
      <p v-else-if="!canEdit" class="rounded border border-dashed p-3 text-xs text-muted-foreground">{{ t("settingsView.adminOnly") }}</p>

      <p v-if="!shown.length" class="text-sm text-muted-foreground">{{ t(query ? "settingsView.noneMatch" : "settingsView.noneAtLevel") }}</p>
      <HostedService v-if="store.isAdmin && scope === 'application' && !query" />
      <section v-for="c in categories" :key="c.name" class="flex flex-col">
        <h3 class="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{{ categoryOf(c.name) }}</h3>
        <div v-for="d in c.items" :key="d.key" class="flex flex-col items-stretch gap-2 border-b py-3 last:border-0 md:flex-row md:items-start md:gap-4">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <span v-if="modified(d)" class="size-1.5 shrink-0 rounded-full bg-primary" :title="t('settingsView.modifiedHere')" />
              <span class="font-medium">{{ labelOf(d) }}</span>
              <code class="text-[11px] text-muted-foreground">{{ d.key }}</code>
              <button v-if="modified(d) && canEdit" type="button" class="ml-1 inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground" :title="t('settingsView.resetTitle')" @click="reset(d)"><RotateCcw class="size-3" /> {{ t("settingsView.reset") }}</button>
            </div>
            <p class="mt-0.5 text-sm text-muted-foreground">{{ descriptionOf(d) }}</p>
            <p v-if="overridden(d)" class="mt-0.5 text-xs text-amber-400">{{ t("settingsView.overridden", { name: store.workspace!.name }) }}</p>
          </div>
          <div class="w-56 shrink-0">
            <label v-if="d.type === 'boolean'" class="flex items-center justify-end gap-2 text-sm">
              <input type="checkbox" class="size-4 accent-primary" :checked="shownValue(d) as boolean" :disabled="!canEdit" @change="commit(d, ($event.target as HTMLInputElement).checked)" />
              {{ shownValue(d) ? t("settingsView.yes") : t("settingsView.no") }}
            </label>
            <Input v-else-if="d.type === 'number'" type="number" class="h-8 text-sm" :min="d.min" :max="d.max" :step="d.step ?? 1" :model-value="shownValue(d) as number" :disabled="!canEdit" @change="commit(d, ($event.target as HTMLInputElement).value)" />
            <select v-else-if="d.type === 'enum'" class="h-8 w-full rounded-md border bg-background px-2 text-sm" :value="shownValue(d)" :disabled="!canEdit" @change="commit(d, ($event.target as HTMLSelectElement).value)">
              <option v-for="o in d.options" :key="o.value" :value="o.value">{{ optionOf(d, o) }}</option>
            </select>
            <Input v-else class="h-8 text-sm" :model-value="shownValue(d) as string" :maxlength="d.maxLength" :disabled="!canEdit" @change="commit(d, ($event.target as HTMLInputElement).value)" />
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
