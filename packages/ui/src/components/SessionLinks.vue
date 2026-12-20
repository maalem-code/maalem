<script setup lang="ts">
import type { LinkKind } from "@maalem/protocol";
import { LINK_KINDS } from "@maalem/protocol";
import { ArrowRightLeft, Link2, X } from "@lucide/vue";
import { computed, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { Button } from "@/components/ui/button";
import { LINK_KEY, LINK_LABEL, LINK_LABEL_REVERSE, linksOpen } from "@/lib/history";
import { useMaalem } from "@/stores/maalem";

/** Links of the selected session: what it continues, depends on or is related to, in Maalem or among the sessions Claude kept. */
const { t } = useI18n();
const store = useMaalem();
const sid = computed(() => store.selected?.id ?? "");
const mine = computed(() => store.linksOf(sid.value));
const others = computed(() => store.wsSessions.filter((s) => s.id !== sid.value && !s.reviewOf));
const to = ref("");
const kind = ref<LinkKind>("related");
const kindName = (k: LinkKind) => t(`historyLib.kind.${LINK_KEY[k]}`);
watch(sid, () => (to.value = others.value[0]?.id ?? ""), { immediate: true });
const claudeTitle = (id: string) => Object.values(store.externalSessions).flatMap((e) => e.sessions).find((s) => s.id === id)?.title ?? t("sessionLinks.claudeFallback", { id: id.slice(0, 8) });

function view(l: (typeof mine.value)[number]) {
  const self = l.from.kind === "maalem" && l.from.id === sid.value;
  const other = self ? l.to : l.from;
  return { other, label: self ? LINK_LABEL[l.kind] : LINK_LABEL_REVERSE[l.kind], name: other.kind === "maalem" ? store.sessionLabel(other.id) : claudeTitle(other.id) };
}
function add() {
  if (!to.value) return;
  store.addLink({ kind: "maalem", id: sid.value }, { kind: "maalem", id: to.value }, kind.value);
}
</script>

<template>
  <section v-if="linksOpen && store.selected" class="shrink-0 border-b bg-muted/20 px-3 py-2 text-xs" :aria-label="t('sessionLinks.label')">
    <div class="flex items-center gap-2">
      <Link2 class="size-3.5 text-muted-foreground" />
      <span class="font-medium">{{ t("sessionLinks.title") }}</span>
      <span class="flex-1" />
      <button type="button" class="text-muted-foreground hover:underline" @click="store.view = { kind: 'history' }">{{ t("sessionLinks.claudeSessions") }}</button>
      <button type="button" class="grid size-5 place-items-center rounded hover:bg-accent" :title="t('common.close')" :aria-label="t('sessionLinks.closeLinks')" @click="linksOpen = false"><X class="size-3.5" /></button>
    </div>
    <p v-if="!mine.length" class="mt-1 text-muted-foreground">{{ t("sessionLinks.none") }}</p>
    <ul v-else class="mt-1 flex flex-col gap-1">
      <li v-for="l in mine" :key="l.id" class="flex flex-wrap items-center gap-2">
        <span class="text-muted-foreground">{{ view(l).label }}</span>
        <button v-if="view(l).other.kind === 'maalem'" type="button" class="min-w-0 truncate font-medium hover:underline" @click="store.select(view(l).other.id)">{{ view(l).name }}</button>
        <span v-else class="min-w-0 truncate font-medium" :title="t('sessionLinks.outside')">{{ view(l).name }}</span>
        <Button size="sm" variant="outline" class="ml-auto h-6 px-2" :title="t('sessionLinks.giveContextTitle')" @click="store.linkContext(l.id, sid)"><ArrowRightLeft class="size-3" /> {{ t("sessionLinks.giveContext") }}</Button>
        <button type="button" class="grid size-5 place-items-center rounded text-muted-foreground hover:bg-accent" :title="t('sessionLinks.removeLink')" :aria-label="t('sessionLinks.removeLink')" @click="store.deleteLink(l.id)"><X class="size-3" /></button>
      </li>
    </ul>
    <p class="mt-1 text-muted-foreground">{{ t("sessionLinks.peers") }}</p>
    <form v-if="others.length" class="mt-2 flex flex-wrap items-center gap-2" @submit.prevent="add">
      <select v-model="kind" class="h-7 rounded-md border bg-background px-1.5" :aria-label="t('sessionLinks.kindLabel')"><option v-for="k in LINK_KINDS" :key="k" :value="k">{{ kindName(k) }}</option></select>
      <select v-model="to" class="h-7 min-w-0 flex-1 rounded-md border bg-background px-1.5" :aria-label="t('sessionLinks.otherSession')"><option v-for="s in others" :key="s.id" :value="s.id">{{ store.sessionLabel(s.id) }}</option></select>
      <Button type="submit" size="sm" variant="outline" class="h-7">{{ t("sessionLinks.link") }}</Button>
    </form>
  </section>
</template>
