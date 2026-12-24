<script setup lang="ts">
import { ref } from "vue";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { columnWidth } from "@/lib/layout";
import { isMobile } from "@/lib/mobile";

/** A page with a list on its left (`side`) that one widens to read long names; the width is remembered under `name`. A phone stacks them. */
const props = withDefaults(defineProps<{ name: string; width?: number }>(), { width: 256 });
defineSlots<{ side?: () => unknown; default: () => unknown }>();
const width = columnWidth(props.name, props.width);
const start = width.value;
// only what the person drags is remembered: in a narrow split the column gives way by itself
const dragging = ref(false);
</script>

<template>
  <div v-if="isMobile" class="flex min-h-0 min-w-0 flex-1 flex-col"><slot name="side" /><slot /></div>
  <ResizablePanelGroup v-else direction="horizontal" class="min-h-0 min-w-0 flex-1">
    <template v-if="$slots.side">
      <ResizablePanel :id="`${name}-side`" :order="1" size-unit="px" :default-size="start" :min-size="160" :max-size="800" class="flex min-w-0 flex-col" @resize="(px: number) => dragging && px && (width = Math.round(px))"><slot name="side" /></ResizablePanel>
      <ResizableHandle :id="`${name}-handle`" class="hover:bg-primary/60" @dragging="(on: boolean) => (dragging = on)" />
    </template>
    <ResizablePanel :id="`${name}-main`" :order="2" :min-size="45" class="flex min-w-0 flex-col"><slot /></ResizablePanel>
  </ResizablePanelGroup>
</template>
