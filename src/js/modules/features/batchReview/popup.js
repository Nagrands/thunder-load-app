// The list is replaced during metadata updates. Resolve its anchor each time.
export function createBatchPopup(onDismiss) {
  let current = null;
  function position() {
    if (!current) return;
    const { menu, anchor } = current;
    const button = anchor();
    if (!button) {
      close();
      return;
    }
    const rect = button.getBoundingClientRect();
    const gap = 8;
    const above = rect.top - gap * 2,
      below = window.innerHeight - rect.bottom - gap * 2;
    menu.style.maxHeight = Math.max(100, above, below) + "px";
    const { width, height } = menu.getBoundingClientRect();
    menu.style.left =
      Math.max(
        gap,
        Math.min(rect.right - width, window.innerWidth - width - gap),
      ) + "px";
    menu.style.top =
      (height <= below || below >= above
        ? rect.bottom + gap
        : Math.max(gap, rect.top - height - gap)) + "px";
  }
  function outside(event) {
    if (
      current &&
      !current.menu.contains(event.target) &&
      !current.anchor()?.contains(event.target)
    )
      close();
  }
  function close(restore = false) {
    if (!current) return false;
    const { menu, anchor } = current;
    current = null;
    document.removeEventListener("pointerdown", outside, true);
    window.removeEventListener("resize", position);
    menu.hidePopover?.();
    menu.hidden = true;
    const button = anchor();
    button?.setAttribute("aria-expanded", "false");
    onDismiss(menu);
    if (restore) button?.focus({ preventScroll: true });
    return true;
  }
  function show(menu, anchor) {
    if (current?.menu !== menu) {
      close();
      current = { menu, anchor };
      menu.hidden = false;
      menu.showPopover?.();
      document.addEventListener("pointerdown", outside, true);
      window.addEventListener("resize", position);
    }
    anchor()?.setAttribute("aria-expanded", "true");
    position();
  }
  return { show, close, position, active: () => current?.menu };
}
