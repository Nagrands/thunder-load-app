const KEY = "thunder.livePreview.corner";
const corners = ["top-left", "top-right", "bottom-left", "bottom-right"];

function savedCorner() {
  try {
    const value = localStorage.getItem(KEY);
    if (corners.includes(value)) return value;
  } catch {}
  return "bottom-right";
}

// Capture only drags on the picture. The seek bar and buttons own their gestures.
export function bindMiniDrag(panel, dialog, signal) {
  panel.dataset.corner = savedCorner();
  let start;
  let dragged = false;
  const on = (name, handler, capture = false) =>
    dialog.addEventListener(name, handler, { capture, signal });

  on("pointerdown", (event) => {
    dragged = false;
    if (
      !panel.classList.contains("is-mini") ||
      event.button !== 0 ||
      !event.isPrimary ||
      event.target.id !== "preview-live-video"
    )
      return;
    start = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      rect: dialog.getBoundingClientRect(),
    };
    event.target.setPointerCapture(start.id);
  });

  on("pointermove", (event) => {
    if (!start || event.pointerId !== start.id) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!dragged && Math.hypot(dx, dy) < 5) return;
    dragged = true;
    const { left, top, right, bottom } = start.rect;
    const x = Math.max(-left, Math.min(dx, window.innerWidth - right));
    const y = Math.max(-top, Math.min(dy, window.innerHeight - bottom));
    dialog.style.transform = `translate(${x}px, ${y}px)`;
  });

  function reset() {
    start = null;
    dialog.style.removeProperty("transform");
  }
  on("pointerup", (event) => {
    if (!start || event.pointerId !== start.id) return;
    const before = dialog.getBoundingClientRect();
    reset();
    if (!dragged) return;
    const row =
      before.top + before.bottom < window.innerHeight ? "top" : "bottom";
    const col =
      before.left + before.right < window.innerWidth ? "left" : "right";
    panel.dataset.corner = row + "-" + col;
    try {
      localStorage.setItem(KEY, panel.dataset.corner);
    } catch {}
    if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      const after = dialog.getBoundingClientRect();
      dialog.animate?.(
        [
          {
            transform: `translate(${before.left - after.left}px, ${before.top - after.top}px)`,
          },
          { transform: "none" },
        ],
        { duration: 180, easing: "ease-out" },
      );
    }
  });
  on("lostpointercapture", reset);
  on("pointercancel", reset);
  on(
    "click",
    (event) => {
      if (dragged && event.detail && event.target.id === "preview-live-video")
        event.stopImmediatePropagation();
    },
    true,
  );
  signal.addEventListener("abort", reset);
}
