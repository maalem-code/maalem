import { ref } from "vue";

/** The slice of localStorage the module uses. */
export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const loadJson = <T>(storage: KeyValueStore, key: string, fallback: T): T => {
  try {
    return JSON.parse(storage.getItem(key) ?? "") as T;
  } catch {
    return fallback;
  }
};

/**
 * What the person has looked at, per browser: when each session was last seen and when they last left the page. The attention inbox
 * folds this with the session state (`lib/attention.ts`); nothing here goes to the daemon.
 */
export function createSeen(storage: KeyValueStore, now: () => number = Date.now) {
  const seenAt = ref<Record<string, number>>(loadJson(storage, "maalem.seenAt", {}));
  const lastVisit = ref<number>(loadJson(storage, "maalem.lastVisit", now()));
  return {
    seenAt,
    lastVisit,
    touchVisit() {
      lastVisit.value = now();
      storage.setItem("maalem.lastVisit", String(lastVisit.value));
    },
    markSeen(id: string) {
      seenAt.value[id] = now();
      storage.setItem("maalem.seenAt", JSON.stringify(seenAt.value));
    },
  };
}
