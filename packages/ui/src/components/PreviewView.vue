<script setup lang="ts">
import { computed, ref, watch } from "vue";
import ApiClient from "./ApiClient.vue";
import ArtifactsPanel from "./ArtifactsPanel.vue";
import ServicesPanel from "./ServicesPanel.vue";
import WebPreview from "./WebPreview.vue";
import { previewTabs } from "@/extensions/host";
import { previewSub as sub } from "@/lib/preview";
import { useMaalem } from "@/stores/maalem";

const store = useMaalem();
const webUrl = ref("");
const apiBase = ref("");
// what the agent showed last; this view is rebuilt per session, so the address is that session's
watch(() => store.previewStates[store.selectedId ?? ""]?.web, (u) => u && (webUrl.value = u), { immediate: true });
watch(() => store.previewStates[store.selectedId ?? ""]?.api, (u) => u && (apiBase.value = u), { immediate: true });
const goWeb = (u: string) => { webUrl.value = u; sub.value = "web"; };
const goApi = (u: string) => { apiBase.value = u; sub.value = "api"; };
const contributed = computed(() => previewTabs.value.find((t) => `ext:${t.ext}:${t.id}` === sub.value));
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <div :class="contributed ? 'min-h-0 flex-1' : 'min-h-0 flex-1 overflow-y-auto'">
      <ServicesPanel v-if="sub === 'services'" @web="goWeb" @api="goApi" />
      <WebPreview v-else-if="sub === 'web'" :url="webUrl" />
      <ApiClient v-else-if="sub === 'api'" :base="apiBase" />
      <ArtifactsPanel v-else-if="sub === 'artifacts'" />
      <component :is="contributed.component" v-else-if="contributed" :key="sub" :api="contributed.api" />
    </div>
  </div>
</template>
