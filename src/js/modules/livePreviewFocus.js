const KEY = "thunder.livePreview.autoPause";

const AUTOPLAY_KEY = "thunder.livePreview.autoplay";

export function liveAutoplayEnabled() {
  try {
    return localStorage.getItem(AUTOPLAY_KEY) !== "0";
  } catch {
    return true;
  }
}

function enabled() {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function initLivePauseSetting() {
  bindSetting("settings-live-autopause", KEY, enabled());
  bindSetting("settings-live-autoplay", AUTOPLAY_KEY, liveAutoplayEnabled());
}

function bindSetting(id, key, initial) {
  const box = document.getElementById(id);
  if (!box || box.dataset.liveBound) return;
  box.dataset.liveBound = "true";
  box.checked = initial;
  box.addEventListener("change", () => {
    try {
      localStorage.setItem(key, box.checked ? "1" : "0");
    } catch {}
  });
}

// Keep the pause reason with the modal, even when a quality change replaces
// the underlying media elements.
export function bindLiveFocus(getPlayer, signal) {
  let autoPaused = false;
  let timer;
  function check() {
    const player = getPlayer();
    if (!player) return;
    if (document.visibilityState === "hidden" || !document.hasFocus()) {
      if (enabled() && !player.paused && !player.clock.ended) {
        autoPaused = true;
        player.pause();
      }
    } else if (autoPaused) {
      autoPaused = false;
      if (player.paused) player.play();
    }
  }
  let transitionUntil = 0;
  function schedule(event) {
    if (
      event.type === "fullscreenchange" ||
      event.type === "live-fullscreen-transition"
    )
      transitionUntil = performance.now() + 1000;
    if (event.type === "focus") transitionUntil = 0;
    clearTimeout(timer);
    // Native fullscreen animations can transiently blur the window.
    timer = setTimeout(
      check,
      Math.max(350, transitionUntil - performance.now()),
    );
  }
  for (const name of ["focus", "blur"])
    window.addEventListener(name, schedule, { signal });
  for (const name of [
    "visibilitychange",
    "fullscreenchange",
    "live-fullscreen-transition",
  ])
    document.addEventListener(name, schedule, { signal });
  signal.addEventListener("abort", () => clearTimeout(timer));
  return () => {
    autoPaused = false;
  };
}
