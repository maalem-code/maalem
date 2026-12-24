/**
 * In the macOS app the window has no title bar: its three buttons sit on the page, which leaves them room (`titlebar` on <html>, see
 * style.css) and is what one drags to move the window. In full screen the buttons go, and so does the room.
 */
interface Overlay extends EventTarget { visible: boolean }
export function followTitleBar(overlay = (navigator as { windowControlsOverlay?: Overlay }).windowControlsOverlay, root = document.documentElement): void {
  if (!overlay) return;
  const apply = () => root.classList.toggle("titlebar", overlay.visible);
  overlay.addEventListener("geometrychange", apply);
  apply();
}
