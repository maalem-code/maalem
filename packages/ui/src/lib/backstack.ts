import { computed, onScopeDispose, shallowReactive, watch } from "vue";

/**
 * "Back" on a phone (the Android button or gesture, the browser's own button): what is open is a stack of layers, and the
 * page's history holds one entry per open layer, so that going back closes the one on top instead of leaving Maalem.
 * The Android app relies on `history.state.mdepth` (MainActivity.java): keep the name.
 */
export interface Layer {
  /** The layer on top has the highest. */
  order: number;
  open: () => boolean;
  close: () => void;
}

export interface BackHistory {
  readonly state: unknown;
  pushState(data: unknown, unused: string): void;
  go(delta: number): void;
}

const depthOf = (state: unknown) => (state as { mdepth?: number } | null)?.mdepth ?? 0;

/** Keeps the history as deep as `depth()`. `popped` is to be called on every `popstate`. */
export function createBackStack(history: BackHistory, depth: () => number, closeTop: () => void) {
  // a reloaded page keeps its entries
  let have = depthOf(history.state);
  /** `go` is asynchronous: nothing is pushed until it has landed. */
  let going = false;

  function sync() {
    if (going) return;
    const want = depth();
    if (want < have) {
      going = true;
      history.go(want - have);
      return;
    }
    while (have < want) history.pushState({ ...(history.state as object | null), mdepth: ++have }, "");
  }

  function popped() {
    const before = have;
    have = depthOf(history.state);
    // one layer for each entry the person went back over (none when the move was ours)
    if (!going) for (let i = have; i < before; i++) closeTop();
    going = false;
    sync();
  }

  return { sync, popped };
}

const layers = shallowReactive<Layer[]>([]);

/** Something "back" closes, for as long as the caller lives. */
export function useBackLayer(layer: Layer): void {
  layers.push(layer);
  onScopeDispose(() => {
    const i = layers.indexOf(layer);
    if (i >= 0) layers.splice(i, 1);
  });
}

/** Ties the layers to the window's history, while `enabled` (the phone layout). Once, from the root component. */
export function useBackButton(enabled: () => boolean, win: Window = window): void {
  const open = () => (enabled() ? layers.filter((l) => l.open()) : []);
  const depth = computed(() => open().length);
  const stack = createBackStack(win.history, () => depth.value, () => open().sort((a, b) => b.order - a.order)[0]?.close());
  const popped = () => {
    // an older entry may carry the address of another workspace
    const url = win.location.href;
    stack.popped();
    win.history.replaceState(win.history.state, "", url);
  };
  win.addEventListener("popstate", popped);
  onScopeDispose(() => win.removeEventListener("popstate", popped));
  watch(depth, stack.sync, { immediate: true, flush: "post" });
}
