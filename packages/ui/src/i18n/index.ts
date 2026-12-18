import { computed, ref } from "vue";
import { createI18n } from "vue-i18n";
import { en } from "./en";
import { fr } from "./fr";

/** Languages the interface has messages for. Add one: a file next to `en.ts` with the same shape, then list it here. */
export const LOCALES = ["fr", "en"] as const;
export type Locale = (typeof LOCALES)[number];
export const FALLBACK: Locale = "en";

/** The language to use from a preference (`auto` or a locale) and the browser's languages, first match wins. Pure, tested. */
export function resolveLocale(pref: string | undefined, browser: readonly string[] = []): Locale {
  if (pref && (LOCALES as readonly string[]).includes(pref)) return pref as Locale;
  for (const l of browser) {
    const base = l.toLowerCase().split("-")[0]!;
    if ((LOCALES as readonly string[]).includes(base)) return base as Locale;
  }
  return FALLBACK;
}

const KEY = "maalem.locale";
const stored = () => (typeof localStorage === "undefined" ? undefined : (localStorage.getItem(KEY) ?? undefined));
const browser = () => (typeof navigator === "undefined" ? [] : [...(navigator.languages ?? [navigator.language])]);

export const i18n = createI18n({
  legacy: false,
  locale: resolveLocale(stored(), []), // before sign-in: the last explicit choice, else English; the browser only counts for `auto`
  fallbackLocale: FALLBACK,
  messages: { fr, en },
  missingWarn: false,
  fallbackWarn: false,
});

const current = ref<Locale>(i18n.global.locale.value as Locale);
/** Change the language ("auto" follows the browser). It is remembered so that the sign-in page speaks it too. */
export function setLocale(pref: string | undefined): void {
  const l = resolveLocale(pref, browser());
  current.value = l;
  i18n.global.locale.value = l;
  if (typeof localStorage !== "undefined") {
    if (pref && pref !== "auto") localStorage.setItem(KEY, pref);
    else localStorage.removeItem(KEY);
  }
  if (typeof document !== "undefined") document.documentElement.lang = l;
}
export const locale = computed(() => current.value);
/** The BCP 47 tag for `Intl` and `toLocaleString`, so dates and amounts follow the language. */
export const formatTag = computed(() => (current.value === "fr" ? "fr-FR" : "en-US"));
/** `t` for code that is not a component (stores, `lib/`). In components use `useI18n()`. */
export const t = (key: string, named?: Record<string, unknown>): string => (named ? i18n.global.t(key, named) : i18n.global.t(key));
