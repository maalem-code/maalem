<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { Globe, House, LockOpen, Waypoints } from "@lucide/vue";
import { useMaalem } from "@/stores/maalem";

/** A thin bar under the page, like VS Code's remote indicator: shown only when the daemon is not on this machine, and says how it is reached. */
const { t } = useI18n();
const store = useMaalem();

const route = computed(() => store.route);
const kind = computed(() => route.value?.kind);
const up = computed(() => store.connected);
const label = computed(() => {
  if (!route.value) return t("statusBar.connecting");
  const base = t(`statusBar.${route.value.kind}`);
  return route.value.via === "turn" ? `${base} · ${t("statusBar.viaTurn")}` : route.value.via === "frames" ? `${base} · ${t("statusBar.viaFrames")}` : base;
});
const tone = computed(() => (!up.value ? "text-muted-foreground" : kind.value === "lan" ? "text-emerald-600 dark:text-emerald-400" : kind.value === "relay" ? "text-amber-600 dark:text-amber-400" : "text-sky-600 dark:text-sky-400"));
const icon = computed(() => (kind.value === "lan" ? House : kind.value === "relay" ? Waypoints : Globe));
const title = computed(() => {
  const r = route.value;
  const name = store.remoteName;
  if (!r) return t("statusBar.connecting");
  const how = r.via === "turn" ? t("statusBar.tipTurn", { name }) : r.via === "frames" ? t("statusBar.tipFrames", { name }) : r.kind === "lan" ? t("statusBar.tipLan", { name }) : t("statusBar.tipInternet", { name });
  const secure = r.via === "http" ? (r.secure ? t("statusBar.tipSecure") : t("statusBar.tipInsecure")) : r.via === "direct" ? t("statusBar.tipDirect") : "";
  const c = r.candidates;
  const detail = c ? t("statusBar.tipCandidates", { local: t(`statusBar.cand.${c.local}`, c.local), remote: t(`statusBar.cand.${c.remote}`, c.remote), protocol: (c.protocol ?? "?").toUpperCase() }) : "";
  return [how, secure, detail, up.value ? "" : t("statusBar.tipDown")].filter(Boolean).join("\n");
});
</script>

<template>
  <footer class="flex h-6 shrink-0 items-center gap-3 border-t bg-muted/30 px-2 text-[0.6875rem] text-muted-foreground" role="status" :aria-label="t('statusBar.label')">
    <span class="flex min-w-0 items-center gap-1.5 font-medium" :class="tone" :title="title">
      <component :is="icon" class="size-3 shrink-0" />
      <span class="truncate">{{ store.remoteName }}</span>
      <span class="shrink-0 font-normal opacity-80">· {{ up ? label : t("statusBar.reconnecting") }}</span>
      <span v-if="route && !route.secure" class="flex shrink-0 items-center gap-0.5 font-normal text-amber-600 dark:text-amber-400"><LockOpen class="size-3" />{{ t("statusBar.insecure") }}</span>
    </span>
  </footer>
</template>
