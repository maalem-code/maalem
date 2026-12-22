<script setup lang="ts">
import { Box, Globe, Play, RefreshCw, Send, Square, RotateCw } from "@lucide/vue";
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { useI18n } from "vue-i18n";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useMaalem } from "@/stores/maalem";

const emit = defineEmits<{ web: [url: string]; api: [base: string] }>();
const store = useMaalem();
const { t } = useI18n();
const pv = computed(() => store.previews[store.selectedId ?? ""]);
const logsOf = ref<string>();
const showOthers = ref(false);
const showAllContainers = ref(false);
const key = (c: string) => `${store.selectedId}/${c}`;

let timer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  store.scanPreview();
  timer = setInterval(() => store.scanPreview(), 5000); // servers come and go while the agent works
});
onBeforeUnmount(() => clearInterval(timer));

function logs(id: string) {
  logsOf.value = logsOf.value === id ? undefined : id;
  if (logsOf.value) store.dockerLogs(id);
}
const containers = computed(() => (pv.value?.docker.ok ? pv.value.docker.containers : []));
const mineC = computed(() => containers.value.filter((c) => c.mine));
const otherC = computed(() => containers.value.filter((c) => !c.mine));
const url = (port: number) => `http://127.0.0.1:${port}`;
const running = (s: string) => s === "running";
</script>

<template>
  <div class="flex flex-col gap-5 p-4">
    <section class="flex flex-col gap-2">
      <div class="flex items-center gap-2">
        <h3 class="text-sm font-medium">{{ t("services.sessionServers") }}</h3>
        <Button size="icon" variant="ghost" class="ml-auto size-7" :title="t('services.rescan')" @click="store.scanPreview()"><RefreshCw class="size-3.5" /></Button>
      </div>
      <p class="text-xs text-muted-foreground">{{ t("services.sessionServersHint") }}</p>
      <p v-if="!pv" class="text-xs text-muted-foreground">{{ t("services.scanning") }}</p>
      <p v-else-if="!pv.mine.length" class="rounded border border-dashed p-3 text-xs text-muted-foreground">{{ t("services.nothingListening") }}</p>
      <ul class="flex flex-col gap-1.5">
        <li v-for="p in pv?.mine" :key="p.pid + ':' + p.port" class="flex flex-wrap items-center gap-2 rounded-lg border px-3 py-2 text-sm">
          <span class="size-2 rounded-full bg-emerald-500" />
          <span class="font-mono">:{{ p.port }}</span>
          <span class="text-xs text-muted-foreground">{{ p.command }} · pid {{ p.pid }}</span>
          <span class="ml-auto flex gap-1">
            <Button size="sm" variant="outline" @click="emit('web', url(p.port))"><Globe class="size-3.5" /> {{ t("services.webPreview") }}</Button>
            <Button size="sm" variant="outline" @click="emit('api', url(p.port))"><Send class="size-3.5" /> {{ t("services.apiClient") }}</Button>
          </span>
        </li>
      </ul>
      <button v-if="pv?.others.length" type="button" class="self-start text-xs text-muted-foreground underline" @click="showOthers = !showOthers">
        {{ t(showOthers ? "services.hideOtherPorts" : "services.showOtherPorts", { count: pv.others.length }) }}
      </button>
      <ul v-if="showOthers" class="flex flex-col gap-1">
        <li v-for="p in pv?.others" :key="p.pid + ':' + p.port" class="flex items-center gap-2 px-3 py-1 text-xs">
          <span class="font-mono">:{{ p.port }}</span><span class="text-muted-foreground">{{ p.command }}</span>
          <span class="ml-auto flex gap-1">
            <Button size="sm" variant="ghost" class="h-6 px-2 text-xs" @click="emit('web', url(p.port))">{{ t("services.web") }}</Button>
            <Button size="sm" variant="ghost" class="h-6 px-2 text-xs" @click="emit('api', url(p.port))">{{ t("services.api") }}</Button>
          </span>
        </li>
      </ul>
    </section>

    <section class="flex flex-col gap-2">
      <h3 class="flex items-center gap-2 text-sm font-medium"><Box class="size-4" /> {{ t("services.docker") }}</h3>
      <p v-if="pv && !pv.docker.ok" class="rounded border border-dashed p-3 text-xs text-muted-foreground">{{ t("services.dockerUnavailable", { reason: pv.docker.reason }) }}</p>
      <template v-else-if="pv">
        <p class="text-xs text-muted-foreground">{{ t("services.dockerHint") }}</p>
        <p v-if="!mineC.length" class="rounded border border-dashed p-3 text-xs text-muted-foreground">{{ t("services.noContainers") }}</p>
        <ul class="flex flex-col gap-1.5">
          <li v-for="c in mineC" :key="c.id" class="rounded-lg border">
            <div class="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <span :class="cn('size-2 rounded-full', running(c.state) ? 'bg-emerald-500' : 'bg-muted-foreground/50')" />
              <span class="font-medium">{{ c.name }}</span>
              <span class="text-xs text-muted-foreground">{{ c.image }} · {{ c.status }}</span>
              <span v-if="c.ports" class="font-mono text-[0.6875rem] text-muted-foreground">{{ c.ports }}</span>
              <span class="ml-auto flex gap-1">
                <Button size="sm" variant="ghost" @click="logs(c.id)">{{ t("services.logs") }}</Button>
                <Button v-if="!running(c.state)" size="sm" variant="ghost" :title="t('services.start')" @click="store.dockerAction(c.id, 'start')"><Play class="size-3.5" /></Button>
                <Button v-else size="sm" variant="ghost" :title="t('services.stop')" @click="store.dockerAction(c.id, 'stop')"><Square class="size-3.5" /></Button>
                <Button size="sm" variant="ghost" :title="t('services.restart')" @click="store.dockerAction(c.id, 'restart')"><RotateCw class="size-3.5" /></Button>
              </span>
            </div>
            <pre v-if="logsOf === c.id" class="max-h-72 overflow-auto whitespace-pre-wrap break-all border-t bg-muted/30 p-3 font-mono text-[0.6875rem] leading-4">{{ store.containerLogs[key(c.id)] ?? t("common.loading") }}</pre>
          </li>
        </ul>
        <button v-if="otherC.length" type="button" class="self-start text-xs text-muted-foreground underline" @click="showAllContainers = !showAllContainers">
          {{ t(showAllContainers ? "services.hideOtherContainers" : "services.showOtherContainers", { count: otherC.length }) }}
        </button>
        <ul v-if="showAllContainers" class="flex max-h-64 flex-col gap-0.5 overflow-y-auto">
          <li v-for="c in otherC" :key="c.id" class="flex items-center gap-2 px-3 py-0.5 text-xs">
            <span :class="cn('size-1.5 rounded-full', running(c.state) ? 'bg-emerald-500' : 'bg-muted-foreground/50')" />
            <span class="truncate">{{ c.name }}</span><Badge variant="outline" class="ml-auto text-[0.625rem]">{{ c.state }}</Badge>
          </li>
        </ul>
      </template>
    </section>
  </div>
</template>
