<script setup lang="ts">
import { ArrowLeft, Circle, Globe, Home, Keyboard, Play, Power, Square, Terminal, Volume1, Volume2 } from "@lucide/vue";
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from "vue";
import type { UiApi } from "@maalem/ext-api";
import { useI18n } from "vue-i18n";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const { t } = useI18n();

/** What the daemon half answers (see ../daemon.ts). */
interface Device {
  serial: string;
  state: string;
  model?: string;
  avd?: string;
  booted?: boolean;
}
interface Status {
  available: boolean;
  reason?: string;
  avds: string[];
  devices: Device[];
}
type Input = { kind: "tap"; x: number; y: number } | { kind: "swipe"; x: number; y: number; x2: number; y2: number; ms?: number } | { kind: "key"; key: string } | { kind: "text"; text: string };

const props = defineProps<{ api: UiApi }>();
const api = props.api;
const status = ref<Status | null>(null);
const apkList = ref<{ path: string; size: number; mtime: number }[]>([]);
const logs = ref<Record<string, string>>({});
// answers from the daemon half
const unsub = [
  api.on("status", (d) => (status.value = d as Status)),
  api.on("apks", (d) => {
    const m = d as { session: string; apks: typeof apkList.value };
    if (m.session === api.selectedSessionId()) apkList.value = m.apks;
  }),
  api.on("log", (d) => (logs.value[(d as { serial: string }).serial] = (d as { text: string }).text)),
  api.on("result", (d) => {
    const m = d as { ok: boolean; message: string };
    (m.ok ? api.toast.success : api.toast.error)(m.message);
  }),
];
const scan = () => api.send("scan");
const startAvd = (avd: string) => api.send("start", { avd });
const stopDevice = (serial: string) => api.send("stop", { serial });
const sendInput = (serial: string, input: Input) => api.send("input", { serial, input });
const findApks = () => api.selectedSessionId() && api.send("apks", { session: api.selectedSessionId() });
const install = (serial: string, p: string) => api.selectedSessionId() && api.send("install", { session: api.selectedSessionId(), serial, path: p });
const openUrlOn = (serial: string, url: string) => api.send("open_url", { serial, url });
const fetchLog = (serial: string) => api.send("logcat", { serial });
const serial = ref("");
const device = computed(() => status.value?.devices.find((d) => d.serial === serial.value));
const apks = computed(() => apkList.value);
const log = computed(() => logs.value[serial.value] ?? "");
const apkPath = ref("");
const panel = ref<"" | "text" | "url" | "log">("");
const toggle = (p: "text" | "url" | "log") => {
  panel.value = panel.value === p ? "" : p;
  if (panel.value === "log" && serial.value) fetchLog(serial.value);
};
watch(apkList, (l) => {
  if (!l.some((a) => a.path === apkPath.value)) apkPath.value = l[0]?.path ?? "";
});
const text = ref("");
const url = ref("");
const frame = ref("");
const frameError = ref("");
const img = ref<HTMLImageElement>();

// pick a device: keep the choice while it exists, else the first one that is up
watch(
  () => status.value?.devices,
  (devs) => {
    if (!devs?.length) return void (serial.value = "");
    if (!devs.some((d) => d.serial === serial.value)) serial.value = (devs.find((d) => d.booted) ?? devs[0]!).serial;
  },
);

// ---- polling: device list every few seconds, screen as fast as the device answers ----
let alive = false;
let scanTimer: ReturnType<typeof setInterval> | undefined;
let frameTimer: ReturnType<typeof setTimeout> | undefined;
async function nextFrame() {
  if (!alive) return;
  const d = device.value;
  if (!d?.booted || document.hidden) {
    frameTimer = setTimeout(nextFrame, 800);
    return;
  }
  try {
    const r = await fetch(`/api/ext/android/screen?serial=${encodeURIComponent(d.serial)}&t=${Date.now()}`, { cache: "no-store" });
    if (r.ok) {
      const u = URL.createObjectURL(await r.blob());
      if (frame.value) URL.revokeObjectURL(frame.value);
      frame.value = u;
      frameError.value = "";
    } else frameError.value = ((await r.json().catch(() => ({}))) as { error?: string }).error ?? `HTTP ${r.status}`;
  } catch (e) {
    frameError.value = e instanceof Error ? e.message : String(e);
  }
  frameTimer = setTimeout(nextFrame, frameError.value ? 1500 : 60);
}
function start() {
  if (alive) return;
  alive = true;
  scan();
  findApks();
  scanTimer = setInterval(scan, 3000);
  nextFrame();
}
function stop() {
  alive = false;
  clearInterval(scanTimer);
  clearTimeout(frameTimer);
}
onMounted(start); // the sub-tab is mounted after its parent was activated
onActivated(start);
onDeactivated(stop);
onBeforeUnmount(() => {
  stop();
  unsub.forEach((u) => u());
  if (frame.value) URL.revokeObjectURL(frame.value);
});

// ---- touch: a short press is a tap, a drag is a swipe ----
let down: { x: number; y: number; t: number } | null = null;
const frac = (e: PointerEvent) => {
  const r = img.value!.getBoundingClientRect();
  return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
};
function onDown(e: PointerEvent) {
  (e.target as Element).setPointerCapture(e.pointerId);
  down = { ...frac(e), t: performance.now() };
}
function onUp(e: PointerEvent) {
  if (!down || !serial.value) return;
  const p = frac(e);
  const moved = Math.hypot(p.x - down.x, p.y - down.y) > 0.015;
  if (moved) sendInput(serial.value, { kind: "swipe", x: down.x, y: down.y, x2: p.x, y2: p.y, ms: Math.min(1500, Math.max(80, performance.now() - down.t)) });
  else sendInput(serial.value, { kind: "tap", x: p.x, y: p.y });
  down = null;
}
const key = (k: "back" | "home" | "recents" | "power" | "volume_up" | "volume_down" | "enter" | "delete") => serial.value && sendInput(serial.value, { kind: "key", key: k });
function sendText() {
  if (!text.value || !serial.value) return;
  sendInput(serial.value, { kind: "text", text: text.value });
  text.value = "";
}
function openUrl() {
  if (!url.value || !serial.value) return;
  // inside the emulator, "localhost" is the emulator itself: the host machine is 10.0.2.2
  const u = serial.value.startsWith("emulator-") ? url.value.replace(/\/\/(localhost|127\.0\.0\.1)(?=[:/]|$)/i, "//10.0.2.2") : url.value;
  openUrlOn(serial.value, u);
}
const running = (avd: string) => status.value?.devices.some((d) => d.avd === avd);
const kb = (n: number) => (n > 1e6 ? t("androidPanel.sizeMb", { n: (n / 1e6).toFixed(1) }) : t("androidPanel.sizeKb", { n: Math.ceil(n / 1e3) }));
</script>

<template>
  <div class="flex h-full min-h-0 flex-col p-2 text-sm">
    <p v-if="!status" class="text-muted-foreground">{{ t("androidPanel.searching") }}</p>
    <p v-else-if="!status.available" class="text-muted-foreground">{{ status.reason }}</p>
    <div v-else class="flex min-h-0 flex-1 flex-col gap-2">
      <!-- device bar: device, emulators, APK -->
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 border-b pb-2 text-xs">
        <select v-if="status.devices.length" v-model="serial" :title="t('androidPanel.device')" class="h-7 rounded-md border bg-background px-2 text-xs">
          <option v-for="d in status.devices" :key="d.serial" :value="d.serial">{{ d.avd ?? d.model ?? d.serial }} · {{ d.booted ? t("androidPanel.ready") : d.state }}</option>
        </select>
        <span v-else class="text-muted-foreground">{{ t("androidPanel.noDevice") }}</span>
        <ul class="flex flex-wrap items-center gap-2">
          <li v-for="a in status.avds" :key="a" class="flex items-center gap-1.5">
            <Circle :class="cn('size-2 shrink-0', running(a) ? 'fill-emerald-500 text-emerald-500' : 'text-muted-foreground')" />
            <span class="font-mono" :title="a">{{ a }}</span>
            <Button v-if="!running(a)" size="sm" variant="outline" class="h-6 px-2" @click="startAvd(a)"><Play class="size-3" /> {{ t("androidPanel.start") }}</Button>
            <Button v-else-if="status.devices.find((d) => d.avd === a)" size="sm" variant="ghost" class="h-6 px-2" :title="t('androidPanel.stopEmulator')" @click="stopDevice(status.devices.find((d) => d.avd === a)!.serial)"><Square class="size-3" /> {{ t("androidPanel.stop") }}</Button>
          </li>
          <li v-if="!status.avds.length" class="text-muted-foreground"><i18n-t keypath="androidPanel.noAvd" tag="span"><template #tool><code>avdmanager</code></template></i18n-t></li>
        </ul>
        <div v-if="device?.booted" class="ml-auto flex min-w-0 items-center gap-1">
          <select v-model="apkPath" :disabled="!apks.length" :title="t('androidPanel.apkTitle')" class="h-7 min-w-0 max-w-64 rounded-md border bg-background px-2 text-xs" @focus="findApks()">
            <option v-if="!apks.length" value="">{{ t("androidPanel.noApk") }}</option>
            <option v-for="a in apks" :key="a.path" :value="a.path">{{ a.path.split("/").slice(-3).join("/") }} ({{ kb(a.size) }})</option>
          </select>
          <Button size="sm" variant="outline" class="h-7 px-2" :disabled="!apkPath" @click="install(device!.serial, apkPath)">{{ t("androidPanel.install") }}</Button>
        </div>
      </div>

      <div class="flex min-h-0 flex-1 gap-2">
        <!-- the screen: takes everything left -->
        <div class="flex min-h-0 min-w-0 flex-1 flex-col items-center justify-center gap-1">
          <div v-if="!device" class="text-center text-muted-foreground">
            <p>{{ t("androidPanel.noneConnected") }}</p>
            <p class="text-xs">{{ t("androidPanel.startHint") }}</p>
          </div>
          <div v-else-if="!device.booted" class="text-muted-foreground">{{ device.state === "device" ? t("androidPanel.booting") : t("androidPanel.deviceState", { state: device.state }) }}</div>
          <template v-else>
            <img
              v-if="frame"
              ref="img"
              :src="frame"
              :alt="t('androidPanel.screenAlt')"
              draggable="false"
              class="min-h-0 max-h-full max-w-full cursor-pointer select-none rounded-[1.5rem] border-4 border-zinc-700 object-contain shadow-lg"
              style="touch-action: none"
              @pointerdown.prevent="onDown"
              @pointerup.prevent="onUp"
            />
            <p v-else class="text-muted-foreground">{{ t("androidPanel.capturing") }}</p>
            <p v-if="frameError" class="text-xs text-destructive">{{ frameError }}</p>
          </template>
        </div>

        <!-- vertical controls -->
        <div v-if="device?.booted" class="flex w-8 shrink-0 flex-col items-center gap-1">
          <Button size="icon" variant="outline" class="size-7" :title="t('androidPanel.back')" @click="key('back')"><ArrowLeft class="size-3.5" /></Button>
          <Button size="icon" variant="outline" class="size-7" :title="t('androidPanel.home')" @click="key('home')"><Home class="size-3.5" /></Button>
          <Button size="icon" variant="outline" class="size-7" :title="t('androidPanel.recents')" @click="key('recents')"><Square class="size-3.5" /></Button>
          <Button size="icon" variant="outline" class="size-7" :title="t('androidPanel.volUp')" @click="key('volume_up')"><Volume2 class="size-3.5" /></Button>
          <Button size="icon" variant="outline" class="size-7" :title="t('androidPanel.volDown')" @click="key('volume_down')"><Volume1 class="size-3.5" /></Button>
          <Button size="icon" variant="outline" class="size-7" :title="t('androidPanel.power')" @click="key('power')"><Power class="size-3.5" /></Button>
          <div class="my-1 h-px w-5 bg-border" />
          <Button size="icon" :variant="panel === 'text' ? 'secondary' : 'ghost'" class="size-7" :title="t('androidPanel.typeText')" @click="toggle('text')"><Keyboard class="size-3.5" /></Button>
          <Button size="icon" :variant="panel === 'url' ? 'secondary' : 'ghost'" class="size-7" :title="t('androidPanel.openUrl')" @click="toggle('url')"><Globe class="size-3.5" /></Button>
          <Button size="icon" :variant="panel === 'log' ? 'secondary' : 'ghost'" class="size-7" :title="t('androidPanel.logcat')" @click="toggle('log')"><Terminal class="size-3.5" /></Button>
        </div>
      </div>

      <!-- hidden by default: opened from the side buttons -->
      <form v-if="device?.booted && panel === 'text'" class="flex gap-1" @submit.prevent="sendText">
        <input v-model="text" :placeholder="t('androidPanel.textPlaceholder')" :title="t('androidPanel.textHint')" class="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs" />
        <Button size="sm" type="submit" variant="outline" class="h-7">{{ t("androidPanel.type") }}</Button>
      </form>
      <form v-if="device?.booted && panel === 'url'" class="flex gap-1" @submit.prevent="openUrl">
        <input v-model="url" placeholder="http://localhost:3000" :title="t('androidPanel.urlHint')" class="h-7 min-w-0 flex-1 rounded-md border bg-background px-2 text-xs" />
        <Button size="sm" type="submit" variant="outline" class="h-7">{{ t("androidPanel.open") }}</Button>
      </form>
      <pre v-if="device?.booted && panel === 'log'" class="max-h-40 shrink-0 overflow-auto rounded border bg-muted/30 p-2 text-[0.625rem] leading-4">{{ log || "…" }}</pre>
    </div>
  </div>
</template>
