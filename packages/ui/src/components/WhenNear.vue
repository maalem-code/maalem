<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from "vue";

/**
 * Holds the place of something long until it comes near what is on screen, then draws it for good (what was typed or unfolded in it stays).
 * Once drawn, the browser still skips it while it is far away. `height`: a guess, in pixels, so that the scroll bar is about right from
 * the start. The scrolling element around it carries `data-scroller`.
 */
const props = defineProps<{ on: boolean; height: number }>();
const emit = defineEmits<{ near: [] }>();
const el = ref<HTMLElement>();
let observer: IntersectionObserver | undefined;
onMounted(() => {
  if (props.on || !el.value) return;
  observer = new IntersectionObserver((seen) => {
    if (!seen.some((e) => e.isIntersecting)) return;
    observer?.disconnect();
    emit("near");
  }, { root: el.value.closest("[data-scroller]"), rootMargin: "1000px 0px" });
  observer.observe(el.value);
});
onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
  <div ref="el" :style="on ? { contentVisibility: 'auto', containIntrinsicSize: `auto none auto ${height}px` } : { height: `${height}px` }"><slot v-if="on" /></div>
</template>
