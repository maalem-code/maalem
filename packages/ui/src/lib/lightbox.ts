import { ref } from "vue";

/** The picture shown large over the page (App.vue draws it). */
export const lightbox = ref<string | null>(null);
export const openImage = (src: string) => (lightbox.value = src);
