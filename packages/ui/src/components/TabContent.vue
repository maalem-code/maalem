<script setup lang="ts">
import FileTab from "./FileTab.vue";
import SessionPanel from "./SessionPanel.vue";
import type { Tab } from "@/lib/editorlayout";

defineProps<{ tab: Tab }>();
</script>

<template>
  <SessionPanel v-if="tab.kind === 'panel'" :panel="tab.panel" />
  <FileTab v-else :scope="tab.scope" :owner="tab.owner" :path="tab.path" />
</template>
