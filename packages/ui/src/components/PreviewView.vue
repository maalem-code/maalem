<script setup lang="ts">
import { computed, ref, watch } from "vue";
import ApiClient from "./ApiClient.vue";
import ServicesPanel from "./ServicesPanel.vue";
import WebPreview from "./WebPreview.vue";
import { previewTabs } from "@/extensions/host";
import { cn } from "@/lib/utils";

const sub = ref<string>("services");
const webUrl = ref("");
const apiBase = ref("");
// the core views, then whatever extensions contribute
const tabs = computed(() => [["services", "Services"], ["web", "Web"], ["api", "API"], ...previewTabs.value.map((t) => [`ext:${t.ext}:${t.id}`, t.label] as const)]);
const contributed = computed(() => previewTabs.value.find((t) => `ext:${t.ext}:${t.id}` === sub.value));
// an extension that gets disabled while its tab is open
watch(tabs, (t) => { if (!t.some(([k]) => k === sub.value)) sub.value = "services"; });
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <div class="flex gap-1 border-b px-3 pt-2">
      <button
        v-for="[k, label] in tabs"
        :key="k"
        type="button"
        :class="cn('rounded-t-md border-b-2 px-3 py-1.5 text-sm', sub === k ? 'border-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground')"
        @click="sub = k"
      >{{ label }}</button>
    </div>
    <div :class="contributed ? 'min-h-0 flex-1' : 'min-h-0 flex-1 overflow-y-auto'">
      <ServicesPanel v-if="sub === 'services'" @web="(u) => ((webUrl = u), (sub = 'web'))" @api="(u) => ((apiBase = u), (sub = 'api'))" />
      <WebPreview v-else-if="sub === 'web'" :url="webUrl" />
      <ApiClient v-else-if="sub === 'api'" :base="apiBase" />
      <component :is="contributed.component" v-else-if="contributed" :key="sub" :api="contributed.api" />
    </div>
  </div>
</template>
