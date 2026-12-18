<script setup lang="ts">
import { RotateCcw, Search } from "@lucide/vue";
import type { SettingDef, SettingScope, SettingValue, SettingValues } from "@maalem/protocol";
import { computed, ref } from "vue";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

/** Settings, VS Code style: one list, three scopes (user, workspace, application), search, reset. */
const store = useMaalem();
const scope = ref<SettingScope>("user");
const query = ref("");

const TABS: { id: SettingScope; label: string; hint: string }[] = [
  { id: "user", label: "Utilisateur", hint: "Vos préférences, sur tous les workspaces et tous vos appareils." },
  { id: "workspace", label: "Workspace", hint: "Propres au workspace ouvert : elles l'emportent sur les vôtres. Réservé aux admins." },
  { id: "application", label: "Application", hint: "Pour toute l'installation (le daemon) : valeurs par défaut de tous. Réservé aux admins." },
];

const values = computed<SettingValues>(() => (scope.value === "user" ? store.settingsUser : scope.value === "application" ? store.settingsApp : (store.workspace ? store.settingsWs[store.workspace.id] : undefined) ?? {}));
const canEdit = computed(() => (scope.value === "user" ? true : store.isAdmin) && (scope.value !== "workspace" || !!store.workspace));
const defs = computed(() => store.settingSchema.filter((d) => d.scopes.includes(scope.value)));
const shown = computed(() => {
  const q = query.value.trim().toLowerCase();
  return defs.value.filter((d) => !q || `${d.label} ${d.key} ${d.description} ${d.category}`.toLowerCase().includes(q));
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
        <h2 class="text-lg font-semibold tracking-tight">Paramètres</h2>
        <p class="text-sm text-muted-foreground">Par défaut, puis l'application, puis vous, puis le workspace : la valeur la plus proche du travail l'emporte.</p>
      </div>

      <div class="flex flex-wrap items-center gap-2 border-b">
        <button v-for="t in TABS" :key="t.id" type="button" :class="cn('-mb-px border-b-2 px-3 py-1.5 text-sm', scope === t.id ? 'border-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground')" @click="scope = t.id">
          {{ t.label }}<span v-if="t.id === 'workspace' && store.workspace" class="ml-1 text-xs text-muted-foreground">· {{ store.workspace.name }}</span>
        </button>
        <div class="relative ml-auto mb-1 w-56">
          <Search class="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input v-model="query" class="h-8 pl-7 text-sm" placeholder="Rechercher un paramètre" />
        </div>
      </div>
      <p class="-mt-2 text-xs text-muted-foreground">{{ TABS.find((t) => t.id === scope)!.hint }}</p>
      <p v-if="scope === 'workspace' && !store.workspace" class="rounded border border-dashed p-3 text-xs text-muted-foreground">Ouvrez un workspace pour régler ses paramètres.</p>
      <p v-else-if="!canEdit" class="rounded border border-dashed p-3 text-xs text-muted-foreground">Seuls les administrateurs modifient ces paramètres. Vous les voyez tels qu'ils sont.</p>

      <p v-if="!shown.length" class="text-sm text-muted-foreground">Aucun paramètre {{ query ? "ne correspond" : "à ce niveau" }}.</p>
      <section v-for="c in categories" :key="c.name" class="flex flex-col">
        <h3 class="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{{ c.name }}</h3>
        <div v-for="d in c.items" :key="d.key" class="flex flex-col items-stretch gap-2 border-b py-3 last:border-0 md:flex-row md:items-start md:gap-4">
          <div class="min-w-0 flex-1">
            <div class="flex items-center gap-2">
              <span v-if="modified(d)" class="size-1.5 shrink-0 rounded-full bg-primary" title="Modifié à ce niveau" />
              <span class="font-medium">{{ d.label }}</span>
              <code class="text-[11px] text-muted-foreground">{{ d.key }}</code>
              <button v-if="modified(d) && canEdit" type="button" class="ml-1 inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground" title="Revenir à la valeur héritée" @click="reset(d)"><RotateCcw class="size-3" /> réinitialiser</button>
            </div>
            <p class="mt-0.5 text-sm text-muted-foreground">{{ d.description }}</p>
            <p v-if="overridden(d)" class="mt-0.5 text-xs text-amber-400">Remplacé par le workspace « {{ store.workspace!.name }} ».</p>
          </div>
          <div class="w-56 shrink-0">
            <label v-if="d.type === 'boolean'" class="flex items-center justify-end gap-2 text-sm">
              <input type="checkbox" class="size-4 accent-primary" :checked="shownValue(d) as boolean" :disabled="!canEdit" @change="commit(d, ($event.target as HTMLInputElement).checked)" />
              {{ shownValue(d) ? "Oui" : "Non" }}
            </label>
            <Input v-else-if="d.type === 'number'" type="number" class="h-8 text-sm" :min="d.min" :max="d.max" :step="d.step ?? 1" :model-value="shownValue(d) as number" :disabled="!canEdit" @change="commit(d, ($event.target as HTMLInputElement).value)" />
            <select v-else-if="d.type === 'enum'" class="h-8 w-full rounded-md border bg-background px-2 text-sm" :value="shownValue(d)" :disabled="!canEdit" @change="commit(d, ($event.target as HTMLSelectElement).value)">
              <option v-for="o in d.options" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
            <Input v-else class="h-8 text-sm" :model-value="shownValue(d) as string" :maxlength="d.maxLength" :disabled="!canEdit" @change="commit(d, ($event.target as HTMLInputElement).value)" />
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
