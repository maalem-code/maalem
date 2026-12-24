import type { AttentionItem } from "./attention";
import { nativeAllowed, nativeBridge, nativeClicks, nativeClose, nativeShow } from "./nativenotify";

/** Desktop notifications that can be acted on: clicking one opens its session, and a question can be answered from it. */
export interface NotificationData {
  session: string;
  permission?: string;
  /** The option id behind each action button. */
  choices?: Record<string, string>;
}
export interface NotificationClick {
  session: string;
  permission?: string;
  /** Set when an answer button was used. */
  optionId?: string;
}

const MAX_BODY = 200;
export const tagOf = (session: string) => `maalem:${session}`;

/** What to show for an item. Only "once" answers get a button: nothing lasting is granted from a notification. */
export function describe(item: AttentionItem, label: string, names: { allow: string; reject: string }) {
  const title = item.ask?.title ?? "";
  const body = title ? (title.length > MAX_BODY ? `${title.slice(0, MAX_BODY)}…` : title) : label;
  const actions: { action: string; title: string }[] = [];
  const choices: Record<string, string> = {};
  for (const [kind, action, name] of [["allow_once", "allow", names.allow], ["reject_once", "reject", names.reject]] as const) {
    const o = item.ask?.options.find((x) => x.kind === kind);
    if (!o) continue;
    actions.push({ action, title: name });
    choices[action] = o.optionId;
  }
  const data: NotificationData = { session: item.sessionId, ...(item.ask ? { permission: item.ask.id, choices } : {}) };
  return { body, actions, data };
}

/** Electron has no notifications from a service worker: there they are plain ones (click only). */
async function worker(): Promise<ServiceWorkerRegistration | undefined> {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator) || /Electron/.test(navigator.userAgent)) return undefined;
  try {
    await navigator.serviceWorker.register("/ui-sw.js");
    return await navigator.serviceWorker.ready;
  } catch {
    return undefined;
  }
}

const plain = new Map<string, Notification>();

export const notificationsSupported = () => !!nativeBridge() || typeof Notification !== "undefined";

/** Whether one may be shown now, asking the person the first time. */
export async function notificationsAllowed(): Promise<boolean> {
  const bridge = nativeBridge();
  if (bridge) return nativeAllowed(bridge);
  if (Notification.permission === "default") await Notification.requestPermission();
  return Notification.permission === "granted";
}

/** The phone app asks as soon as they are wanted: by the time there is one to show, the app may be in the background, where Android shows no dialog. */
export function askNativeNotifications(): void {
  const bridge = nativeBridge();
  if (bridge) void nativeAllowed(bridge);
}

/** Clicks that do not come back through the page's own objects: those of the phone app. */
export function watchNotificationClicks(onClick: (c: NotificationClick) => void): void {
  const bridge = nativeBridge();
  if (bridge) nativeClicks(bridge, onClick);
}

export async function showNotification(title: string, item: AttentionItem, label: string, names: { allow: string; reject: string }, onClick: (c: NotificationClick) => void): Promise<void> {
  const { body, actions, data } = describe(item, label, names);
  const tag = tagOf(item.sessionId);
  const bridge = nativeBridge();
  if (bridge) return nativeShow(bridge, title, body, actions, data);
  const reg = await worker();
  // `actions` and `renotify` are for service worker notifications; the DOM types do not list them
  if (reg) return reg.showNotification(title, { body, tag, data, actions, renotify: true } as NotificationOptions);
  const n = new Notification(title, { body, tag });
  n.onclick = () => {
    window.focus();
    n.close();
    onClick({ session: data.session });
  };
  plain.set(tag, n);
}

/** The session no longer waits: its notification goes away. */
export async function closeNotification(session: string): Promise<void> {
  const tag = tagOf(session);
  const bridge = nativeBridge();
  if (bridge) return nativeClose(bridge, session);
  plain.get(tag)?.close();
  plain.delete(tag);
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  const reg = await navigator.serviceWorker.getRegistration();
  for (const n of (await reg?.getNotifications({ tag })) ?? []) n.close();
}
