/**
 * Notifications of the phone app (packages/mobile): an Android WebView has neither `Notification` nor push.
 * The app gives the page Capacitor's native bridge, used here directly so that the web build holds no
 * Capacitor package.
 */
import type { NotificationClick, NotificationData } from "./desktopnotify";

interface Bridge {
  isNativePlatform?: () => boolean;
  isPluginAvailable?: (name: string) => boolean;
  nativePromise: <T>(plugin: string, method: string, options?: unknown) => Promise<T>;
  addListener: (plugin: string, event: string, callback: (e: unknown) => void) => unknown;
}

const PLUGIN = "LocalNotifications";

export function nativeBridge(): Bridge | undefined {
  const c = (globalThis as { Capacitor?: Bridge }).Capacitor;
  return c?.isNativePlatform?.() && c.isPluginAvailable?.(PLUGIN) !== false ? c : undefined;
}

/** Android identifies a notification by a 32-bit integer: one per session, so that a newer one replaces it. */
export function notificationId(session: string): number {
  let h = 0;
  for (let i = 0; i < session.length; i++) h = (Math.imul(h, 31) + session.charCodeAt(i)) | 0;
  return Math.abs(h % 2147483647) || 1;
}

export async function nativeAllowed(bridge: Bridge): Promise<boolean> {
  let { display } = await bridge.nativePromise<{ display: string }>(PLUGIN, "checkPermissions");
  if (display.startsWith("prompt")) ({ display } = await bridge.nativePromise<{ display: string }>(PLUGIN, "requestPermissions"));
  return display === "granted";
}

export async function nativeShow(bridge: Bridge, title: string, body: string, actions: { action: string; title: string }[], data: NotificationData): Promise<void> {
  let actionTypeId: string | undefined;
  if (actions.length) {
    actionTypeId = `maalem_${actions.map((a) => a.action).join("_")}`;
    await bridge.nativePromise(PLUGIN, "registerActionTypes", { types: [{ id: actionTypeId, actions: actions.map((a) => ({ id: a.action, title: a.title })) }] });
  }
  // Shown at once: nothing to set an alarm for. Without this the plugin takes it for an alarm, and on Android 12+
  // opens the "Alarms & reminders" settings instead, which from the background shows nothing at all
  await bridge.nativePromise(PLUGIN, "schedule", { notifications: [{ id: notificationId(data.session), title, body, actionTypeId, extra: data, isExactNotification: false }] });
}

export async function nativeClose(bridge: Bridge, session: string): Promise<void> {
  await bridge.nativePromise(PLUGIN, "cancel", { notifications: [{ id: notificationId(session) }] });
}

/** A tap or an answer button. The app keeps the event until this listens, so a tap that started the page is not lost. */
export function nativeClicks(bridge: Bridge, onClick: (c: NotificationClick) => void): void {
  bridge.addListener(PLUGIN, "localNotificationActionPerformed", (e) => {
    const { actionId, notification } = e as { actionId: string; notification: { extra?: NotificationData } };
    const data = notification.extra;
    if (data?.session) onClick({ session: data.session, permission: data.permission, optionId: data.choices?.[actionId] });
  });
}
