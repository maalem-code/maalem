/**
 * A phone's keyboard covers the page instead of resizing it (iOS): the browser scrolls the document to show the field,
 * and now and then leaves it scrolled once the keyboard is gone, with a blank strip at the bottom and the header out of
 * sight. While it is open the interface takes the height that is left (`--app-height`), so there is nothing to scroll;
 * once no field has the focus the page is put back.
 */

/** Less than this is a browser's toolbar coming and going, not a keyboard. */
const KEYBOARD_MIN = 120;

/** The height to give the interface, or nothing for the whole screen. */
export function appHeight(s: { editing: boolean; layout: number; visible: number; scale: number }): number | undefined {
  if (s.scale > 1.01 || !s.editing) return undefined; // pinched: the visible part is small on purpose
  return s.layout - s.visible > KEYBOARD_MIN ? Math.round(s.visible) : undefined;
}

const isField = (el: Element | null) => !!el?.matches("input, textarea, select, [contenteditable]:not([contenteditable=false])");

export function followKeyboard(win: Window = window): void {
  const vv = win.visualViewport;
  if (!vv) return;
  const root = win.document.documentElement;
  const apply = () => {
    const height = appHeight({ editing: isField(win.document.activeElement), layout: root.clientHeight, visible: vv.height, scale: vv.scale });
    if (height) root.style.setProperty("--app-height", `${height}px`);
    else root.style.removeProperty("--app-height");
    if (vv.scale <= 1.01 && (win.scrollY || vv.offsetTop)) win.scrollTo(0, 0);
  };
  vv.addEventListener("resize", apply);
  vv.addEventListener("scroll", apply);
  // closing the keyboard does not always report a resize, and its animation ends after the focus is gone
  win.document.addEventListener("focusout", () => [50, 400].forEach((ms) => win.setTimeout(apply, ms)));
}
