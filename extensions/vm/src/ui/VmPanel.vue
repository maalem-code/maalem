<script setup lang="ts">
/// <reference path="./novnc.d.ts" />
import type RFB from "@novnc/novnc";
import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { Keyboard, Monitor, RotateCw, SquareTerminal } from "@lucide/vue";
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";
import type { UiApi } from "@maalem/ext-api";
import { useI18n } from "vue-i18n";
import { Button } from "@/components/ui/button";

/** The screen (noVNC) or a serial console (xterm) of a QEMU machine of the daemon's machine (daemon half: ../daemon.ts). */
const props = defineProps<{ api: UiApi }>();
const { t } = useI18n();
const api = props.api;
interface End {
  key: string;
  kind: "screen" | "serial";
  at: string;
}
interface Machine {
  pid: number;
  name: string;
  command: string;
  endpoints: End[];
}
const machines = ref<Machine[] | null>(null);
const chosen = ref("");
const state = ref<"" | "connecting" | "open" | "closed">("");
const error = ref("");
const host = ref<HTMLElement>();
const options = computed(() => (machines.value ?? []).flatMap((m) => m.endpoints.map((e) => ({ ...e, machine: m }))));
const end = computed(() => options.value.find((o) => o.key === chosen.value));
const unreachable = computed(() => (machines.value ?? []).filter((m) => !m.endpoints.length));

const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const toB64 = (b: Uint8Array) => {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};

let id = "";
let rfb: RFB | undefined;
let term: Terminal | undefined;
let fit: FitAddon | undefined;
let observer: ResizeObserver | undefined;
let early: ArrayBuffer[] = [];

/** What noVNC takes in place of a WebSocket: its bytes travel in the extension's messages. */
function channel(linkId: string) {
  return {
    binaryType: "arraybuffer",
    protocol: "",
    readyState: 0,
    onopen: null as null | (() => void),
    onmessage: null as null | ((e: { data: ArrayBuffer }) => void),
    onerror: null as null | (() => void),
    onclose: null as null | ((e: { code: number; reason: string }) => void),
    send(data: ArrayBuffer | ArrayBufferView) {
      const bytes = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
      api.send("input", { id: linkId, data: toB64(bytes) }); // encoded now: noVNC reuses its buffer
    },
    close() {
      this.readyState = 3;
    },
  };
}
let ch: ReturnType<typeof channel> | undefined;

function detach() {
  if (id) api.send("close", { id });
  id = "";
  rfb?.disconnect();
  rfb = undefined;
  ch = undefined;
  early = [];
  term?.dispose();
  term = fit = undefined;
  if (host.value) host.value.replaceChildren();
  state.value = "";
}

function connect() {
  detach();
  const target = end.value;
  if (!target || !host.value) return;
  id = crypto.randomUUID();
  error.value = "";
  state.value = "connecting";
  if (target.kind === "serial") {
    const css = getComputedStyle(document.body);
    const root = getComputedStyle(document.documentElement);
    term = new Terminal({
      cursorBlink: true,
      convertEol: false,
      scrollback: 5000,
      fontSize: Math.round((parseFloat(root.fontSize) || 16) * 0.75),
      fontFamily: root.getPropertyValue("--font-mono") || "ui-monospace, Menlo, monospace",
      theme: { background: css.backgroundColor, foreground: css.color },
    });
    fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host.value);
    fit.fit();
    const linkId = id;
    term.onData((s) => api.send("input", { id: linkId, data: toB64(new TextEncoder().encode(s)) }));
  } else ch = channel(id);
  api.send("open", { id, key: target.key });
}

// noVNC reads `window` as soon as it is imported, and is only needed for a screen
async function screen() {
  const mine = ch;
  const { default: Rfb } = await import("@novnc/novnc");
  if (!mine || mine !== ch || !host.value) return;
  rfb = new Rfb(host.value, mine);
  rfb.scaleViewport = true;
  rfb.focusOnClick = true;
  rfb.background = "transparent";
  rfb.addEventListener("credentialsrequired", () => {
    const password = prompt(t("vmPanel.password"));
    if (password) rfb?.sendCredentials({ password });
  });
  mine.readyState = 1;
  mine.onopen?.();
  // what arrived while noVNC was loading (the server speaks first)
  for (const data of early.splice(0)) mine.onmessage?.({ data });
}

const unsub = [
  api.on("machines", (d) => {
    machines.value = (d as { machines: Machine[] }).machines;
    if (!end.value) chosen.value = options.value[0]?.key ?? "";
  }),
  api.on("opened", (d) => {
    if ((d as { id: string }).id !== id) return;
    state.value = "open";
    if (ch) void screen();
    else term?.focus();
  }),
  api.on("data", (d) => {
    const m = d as { id: string; data: string };
    if (m.id !== id) return;
    const bytes = b64(m.data);
    if (ch && rfb) ch.onmessage?.({ data: bytes.buffer });
    else if (ch) early.push(bytes.buffer);
    else term?.write(bytes);
  }),
  api.on("closed", (d) => {
    const m = d as { id: string; error: string };
    if (m.id !== id) return;
    id = "";
    state.value = "closed";
    error.value = m.error;
    ch?.onclose?.({ code: 1000, reason: m.error });
  }),
];

watch(chosen, connect, { flush: "post" });

let timers: ReturnType<typeof setInterval>[] = [];
function start() {
  if (timers.length) return;
  api.send("scan");
  timers = [setInterval(() => api.send("scan"), 4000), setInterval(() => id && api.send("ping", { id }), 20_000)];
}
function stop() {
  timers.forEach(clearInterval);
  timers = [];
}
onMounted(() => {
  observer = new ResizeObserver(() => host.value?.clientWidth && fit?.fit());
  observer.observe(host.value!);
  start();
});
onActivated(start);
onDeactivated(stop);
onBeforeUnmount(() => {
  stop();
  detach();
  observer?.disconnect();
  unsub.forEach((u) => u());
});
</script>

<template>
  <div class="flex h-full min-h-0 flex-col bg-background text-sm">
    <div class="flex flex-wrap items-center gap-2 border-b p-2 text-xs">
      <select v-if="options.length" v-model="chosen" :title="t('vmPanel.console')" class="h-7 min-w-0 max-w-full rounded-md border bg-background px-2 text-xs">
        <option v-for="o in options" :key="o.key" :value="o.key">{{ o.kind === "screen" ? t("vmPanel.screen") : t("vmPanel.serial") }} · {{ o.machine.name }} · {{ o.at }}</option>
      </select>
      <template v-if="end">
        <component :is="end.kind === 'screen' ? Monitor : SquareTerminal" class="size-3.5 text-muted-foreground" />
        <span class="text-muted-foreground">{{ state ? t(`vmPanel.state.${state}`) : "" }}</span>
        <Button v-if="end.kind === 'screen' && state === 'open'" size="sm" variant="outline" class="ml-auto h-7" @click="rfb?.sendCtrlAltDel()"><Keyboard class="size-3.5" /> Ctrl+Alt+Del</Button>
        <Button size="sm" variant="ghost" :class="end.kind === 'screen' && state === 'open' ? 'h-7' : 'ml-auto h-7'" @click="connect"><RotateCw class="size-3.5" /> {{ t("vmPanel.reconnect") }}</Button>
      </template>
    </div>
    <p v-if="error" class="px-3 py-1 text-xs text-destructive">{{ error }}</p>
    <div v-if="machines && !options.length" class="space-y-2 p-4 text-muted-foreground">
      <p>{{ machines.length ? t("vmPanel.noConsole") : t("vmPanel.noMachine") }}</p>
      <p class="text-xs">{{ t("vmPanel.hint") }}</p>
      <pre class="overflow-x-auto rounded border bg-muted/30 p-2 text-xs">-vnc 127.0.0.1:0 -serial unix:/tmp/serial.sock,server,nowait</pre>
      <pre v-for="m in unreachable" :key="m.pid" class="overflow-x-auto rounded border p-2 text-[0.625rem]">{{ m.pid }} {{ m.command }}</pre>
    </div>
    <div v-show="options.length" ref="host" class="min-h-0 flex-1 overflow-hidden p-1" />
  </div>
</template>
