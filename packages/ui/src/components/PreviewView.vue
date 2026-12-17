<script setup lang="ts">
import { ref } from "vue";
import ApiClient from "./ApiClient.vue";
import ServicesPanel from "./ServicesPanel.vue";
import WebPreview from "./WebPreview.vue";
import { cn } from "@/lib/utils";

const sub = ref<"services" | "web" | "api">("services");
const webUrl = ref("");
const apiBase = ref("");
const TABS = [["services", "Services"], ["web", "Web"], ["api", "API"]] as const;
</script>

<template>
  <div class="flex h-full min-h-0 flex-col">
    <div class="flex gap-1 border-b px-3 pt-2">
      <button
        v-for="[k, label] in TABS"
        :key="k"
        type="button"
        :class="cn('rounded-t-md border-b-2 px-3 py-1.5 text-sm', sub === k ? 'border-primary font-medium' : 'border-transparent text-muted-foreground hover:text-foreground')"
        @click="sub = k"
      >{{ label }}</button>
    </div>
    <div class="min-h-0 flex-1 overflow-y-auto">
      <ServicesPanel v-if="sub === 'services'" @web="(u) => ((webUrl = u), (sub = 'web'))" @api="(u) => ((apiBase = u), (sub = 'api'))" />
      <WebPreview v-else-if="sub === 'web'" :url="webUrl" />
      <ApiClient v-else :base="apiBase" />
    </div>
  </div>
</template>
