// URL validation, tool availability and format selection share one split button.
export function setDownloadActionsEnabled(enabled) {
  const more = document.getElementById("download-more");
  for (const button of [
    document.getElementById("download-button"),
    more,
    document.getElementById("enqueue-button"),
  ]) {
    if (!button) continue;
    button.disabled = !enabled;
    button.setAttribute("aria-disabled", String(!enabled));
  }
  if (!enabled) more?.popoverTargetElement?.hidePopover?.();
}
