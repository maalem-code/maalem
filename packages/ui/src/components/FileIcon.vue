<script setup lang="ts">
import { File } from "@lucide/vue";
import { computed } from "vue";
import { fileIconUrl } from "@/lib/fileicon";

/** The icon of a file, by its name or path (`lib/filetypes`). */
const props = defineProps<{ name: string }>();
const url = computed(() => fileIconUrl(props.name));
</script>

<template>
  <img v-if="url" :src="url" alt="" draggable="false" class="size-4 shrink-0" />
  <File v-else class="size-4 shrink-0 p-px text-muted-foreground" />
</template>
