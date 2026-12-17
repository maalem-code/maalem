<script setup lang="ts">
import { computed } from "vue";
import EditorGroup from "./EditorGroup.vue";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import type { Node } from "@/lib/editorlayout";

/** A group of tabs, or a split of nodes (side by side for "row", stacked for "column"). */
const props = defineProps<{ node: Node }>();
// a change of structure starts the split over with equal sizes
const shape = computed(() => (props.node.type === "split" ? props.node.children.map((c) => c.id).join() : ""));
</script>

<template>
  <EditorGroup v-if="node.type === 'group'" :group="node" />
  <ResizablePanelGroup v-else :key="shape" :direction="node.dir === 'row' ? 'horizontal' : 'vertical'">
    <template v-for="(c, i) in node.children" :key="c.id">
      <ResizableHandle v-if="i > 0" />
      <ResizablePanel :id="c.id" :order="i" :min-size="12"><EditorNode :node="c" /></ResizablePanel>
    </template>
  </ResizablePanelGroup>
</template>
