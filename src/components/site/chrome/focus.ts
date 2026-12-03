// gs-web.css gives links and buttons `transition: .25s` (all properties), so when a hidden panel opens, its
// controls inherit `visibility: visible` through a transition that starts at "hidden": for the first frame they cannot
// take focus. This focuses an element as soon as it can, trying again on the next frames.
export function focusWhenVisible(el: HTMLElement | null | undefined, frames = 30): void {
  if (!el) return;
  el.focus({ preventScroll: true });
  if (document.activeElement !== el && frames > 0) requestAnimationFrame(() => focusWhenVisible(el, frames - 1));
}
