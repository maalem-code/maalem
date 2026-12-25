import { shallowRef } from "vue";

/** The icon theme, once loaded: a page is drawn meanwhile, and if it cannot be read. */
const theme = shallowRef<typeof import("./filetypes/icons")>();
let asked = false;

/** The address of a file's icon, by its name; undefined while the theme loads. */
export function fileIconUrl(name: string): string | undefined {
  if (!asked) {
    asked = true;
    import("./filetypes/icons").then((m) => (theme.value = m)).catch(() => (asked = false));
  }
  return theme.value?.iconUrl(name);
}
