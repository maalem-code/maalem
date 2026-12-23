<script setup lang="ts">
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { RotateCw } from "@lucide/vue";
import { onActivated, onBeforeUnmount, onMounted, ref, watch } from "vue";
import type { UiApi } from "@maalem/ext-api";
import { useI18n } from "vue-i18n";
import { Button } from "@/components/ui/button";

/** A shell in the session's worktree (daemon half: ../daemon.ts). One terminal per session, kept by the daemon while the page is away. */
const props = defineProps<{ api: UiApi }>();
const { t } = useI18n();
const api = props.api;
const host = ref<HTMLElement>();
const exited = ref<number | null>(null);
let term: Terminal | undefined;
let fit: FitAddon | undefined;
let observer: ResizeObserver | undefined;
let styles: MutationObserver | undefined;
let current = "";

/** One stable id per session, remembered by the tab so that a reload finds its terminal again. */
function idFor(session: string): string {
  const key = `maalem.term.${session}`;
  let id = sessionStorage.getItem(key);
  if (!id) sessionStorage.setItem(key, (id = crypto.randomUUID()));
  return id;
}
const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** xterm draws in pixels: derive them from the page's zoom (root font size) and follow the code font. */
function look() {
  const root = getComputedStyle(document.documentElement);
  return {
    fontSize: Math.round((parseFloat(root.fontSize) || 16) * 0.75), // text-xs, like the other code views: 12px at 100%
    fontFamily: root.getPropertyValue("--font-mono") || "ui-monospace, Menlo, monospace",
  };
}
/** Only while shown: xterm cannot measure a cell on a hidden or detached element. */
function refit() {
  if (!term || !host.value?.clientWidth) return;
  const next = look();
  if (term.options.fontSize !== next.fontSize) term.options.fontSize = next.fontSize;
  if (term.options.fontFamily !== next.fontFamily) term.options.fontFamily = next.fontFamily;
  fit?.fit();
}

function open() {
  const session = api.selectedSessionId();
  if (!session || !term) return;
  current = idFor(session);
  exited.value = null;
  term.reset();
  fit?.fit();
  api.send("open", { id: current, session, cols: term.cols, rows: term.rows });
}
function relaunch() {
  const session = api.selectedSessionId();
  if (session) sessionStorage.removeItem(`maalem.term.${session}`);
  open();
}

const unsub = [
  api.on("data", (d) => {
    const m = d as { id: string; data: string };
    if (m.id === current) term?.write(b64(m.data));
  }),
  api.on("exit", (d) => {
    const m = d as { id: string; code: number };
    if (m.id === current) exited.value = m.code ?? 0;
  }),
];

onMounted(() => {
  const css = getComputedStyle(document.body);
  term = new Terminal({
    cursorBlink: true,
    ...look(),
    theme: { background: css.backgroundColor, foreground: css.color },
    scrollback: 5000,
  });
  fit = new FitAddon();
  term.loadAddon(fit);
  term.open(host.value!);
  term.onData((data) => current && api.send("input", { id: current, data }));
  term.onResize(({ cols, rows }) => current && api.send("resize", { id: current, cols, rows }));
  observer = new ResizeObserver(refit);
  observer.observe(host.value!);
  // The zoom and code font settings are applied to the root element's style.
  styles = new MutationObserver(refit);
  styles.observe(document.documentElement, { attributes: true, attributeFilter: ["style"] });
  open();
  term.focus();
});
onActivated(() => {
  refit();
  term?.focus();
});
watch(() => api.selectedSessionId(), open);
onBeforeUnmount(() => {
  unsub.forEach((u) => u());
  observer?.disconnect();
  styles?.disconnect();
  term?.dispose();
});
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-background">
    <p v-if="!api.selectedSessionId()" class="p-4 text-sm text-muted-foreground">{{ t("terminalPanel.noSession") }}</p>
    <div v-show="api.selectedSessionId()" ref="host" class="min-h-0 flex-1 overflow-hidden p-2" />
    <div v-if="exited !== null" class="flex items-center gap-2 border-t px-3 py-1.5 text-xs text-muted-foreground">
      {{ t("terminalPanel.ended", { code: exited }) }}
      <Button size="sm" variant="outline" class="ml-auto h-7" @click="relaunch"><RotateCw class="size-3.5" /> {{ t("terminalPanel.relaunch") }}</Button>
    </div>
  </div>
</template>
