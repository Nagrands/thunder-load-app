const KEY = "thunder.livePreview.autoPause";

function enabled() {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function initLivePauseSetting() {
  const box = document.getElementById("settings-live-autopause");
  if (!box || box.dataset.liveBound) return;
  box.dataset.liveBound = "true";
  box.checked = enabled();
  box.addEventListener("change", () => {
    try {
      localStorage.setItem(KEY, box.checked ? "1" : "0");
    } catch {}
  });
}

// Keep the pause reason with the modal, even when a quality change replaces
// the underlying media elements.
export function bindLiveFocus(getPlayer, signal, onIntent) {
  let autoPaused = false;
  let timer;
  function check() {
    const player = getPlayer();
    if (!player) return;
    if (document.visibilityState === "hidden" || !document.hasFocus()) {
      if (enabled() && !player.clock.paused && !player.clock.ended) {
        autoPaused = true;
        onIntent(false);
        player.pause();
      }
    } else if (autoPaused) {
      autoPaused = false;
      onIntent(true);
      if (player.clock.paused) player.play();
    }
  }
  function schedule() {
    clearTimeout(timer);
    // Native fullscreen animations can transiently blur the window.
    timer = setTimeout(check, 350);
  }
  for (const name of ["focus", "blur"])
    window.addEventListener(name, schedule, { signal });
  for (const name of ["visibilitychange", "fullscreenchange"])
    document.addEventListener(name, schedule, { signal });
  signal.addEventListener("abort", () => clearTimeout(timer));
  return () => {
    autoPaused = false;
  };
}
