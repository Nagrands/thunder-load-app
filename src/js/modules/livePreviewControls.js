function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return "–:––";
  const two = (n) => String(Math.floor(n) % 60).padStart(2, "0");
  const prefix =
    seconds >= 3600
      ? Math.floor(seconds / 3600) + ":" + two(seconds / 60)
      : Math.floor(seconds / 60);
  return prefix + ":" + two(seconds);
}

export function bindLiveControls(dialog, video, player, signal, manualAction) {
  const { clock } = player;
  const find = (selector) => dialog.querySelector(selector);
  const control = (id) => find("#preview-live-" + id);
  const seek = control("seek");
  const speed = control("speed");
  const volume = control("volume");
  const mute = control("mute");
  const toggle = control("toggle");
  const fullscreen = control("fullscreen");
  const hint = find(".live-hint");
  const feedback = find(".live-feedback");
  const on = (el, name, fn, options) =>
    el.addEventListener(name, fn, { ...options, signal });
  let hideTimer, feedbackTimer, clickTimer;
  let overPanel = false;
  let dragging = false;
  let keyboard = false;

  const mini = () => dialog.parentElement.classList.contains("is-mini");
  function reveal() {
    clearTimeout(hideTimer);
    dialog.classList.remove("is-idle");
    if (mini() || player.paused || overPanel || dragging || keyboard) return;
    hideTimer = setTimeout(() => {
      if (mini() || player.paused) return;
      if (dialog.contains(document.activeElement))
        dialog.focus({ preventScroll: true });
      dialog.classList.add("is-idle");
    }, 2500);
  }

  function flash(icon, value = "") {
    clearTimeout(feedbackTimer);
    feedback.querySelector("i").className = "fa-solid fa-" + icon;
    feedback.querySelector("span").textContent = value;
    feedback.hidden = false;
    feedbackTimer = setTimeout(() => (feedback.hidden = true), 750);
  }

  function renderTime() {
    const { duration, currentTime } = clock;
    const known = Number.isFinite(duration) && duration > 0;
    seek.disabled = !known;
    seek.max = known ? duration : 0;
    seek.value = currentTime;
    seek.setAttribute("aria-valuetext", formatTime(currentTime));
    seek.style.setProperty(
      "--fill",
      known ? (100 * currentTime) / duration + "%" : "0%",
    );
    find(".live-time span:first-child").textContent = formatTime(currentTime);
    find(".live-time span:last-child").textContent = formatTime(duration);
  }

  function renderSound() {
    const silent = clock.muted || clock.volume === 0;
    const icon = silent
      ? "volume-xmark"
      : clock.volume < 0.5
        ? "volume-low"
        : "volume-high";
    volume.value = silent ? 0 : Math.round(clock.volume * 100);
    volume.style.setProperty("--fill", volume.value + "%");
    mute.setAttribute("aria-pressed", String(silent));
    mute.querySelector("i").className = "fa-solid fa-" + icon;
    return icon;
  }

  function sound(percent, muted = false) {
    player.setSound(percent / 100, muted);
    flash(renderSound(), volume.value + "%");
    reveal();
  }
  function changeVolume(step) {
    sound(Number(volume.value) + step);
  }
  function toggleMute() {
    sound((clock.volume || 1) * 100, !clock.muted && clock.volume > 0);
  }
  function jump(delta) {
    if (seek.disabled) return;
    player.seek(clock.currentTime + delta);
    flash(delta > 0 ? "rotate-right" : "rotate-left", String(Math.abs(delta)));
    renderTime();
  }
  function renderPlay() {
    toggle.querySelector("i").className = player.paused
      ? "fa-solid fa-play"
      : "fa-solid fa-pause";
    reveal();
  }
  function togglePlay() {
    manualAction();
    if (player.paused) {
      if (clock.ended) player.seek(0);
      player.play();
    } else {
      player.pause();
    }
    renderPlay();
  }
  function renderFullscreen() {
    const full = document.fullscreenElement === dialog;
    fullscreen.setAttribute("aria-pressed", String(full));
    fullscreen.querySelector("i").className = full
      ? "fa-solid fa-compress"
      : "fa-solid fa-expand";
    reveal();
  }
  async function toggleFullscreen() {
    if (mini()) {
      control("restore").click();
      return;
    }
    clearTimeout(clickTimer);
    document.dispatchEvent(new Event("live-fullscreen-transition"));
    try {
      if (document.fullscreenElement === dialog)
        await document.exitFullscreen();
      else await dialog.requestFullscreen();
    } catch {
      if (!signal.aborted) {
        renderFullscreen();
        document.dispatchEvent(new Event("live-fullscreen-transition"));
      }
    }
  }

  function resize() {
    if (video.videoWidth && video.videoHeight)
      dialog.style.setProperty(
        "--live-ratio",
        String(video.videoWidth / video.videoHeight),
      );
  }
  resize();
  on(video, "resize", resize);
  on(toggle, "click", togglePlay);
  on(control("back"), "click", () => jump(-10));
  on(control("forward"), "click", () => jump(10));
  on(mute, "click", toggleMute);
  on(volume, "input", () => sound(Number(volume.value)));
  on(seek, "input", () => {
    player.seek(Number(seek.value));
    renderTime();
  });
  on(seek, "pointermove", (e) => {
    if (seek.disabled) return;
    const { left, width } = seek.getBoundingClientRect();
    const x = Math.min(width, Math.max(0, e.clientX - left));
    hint.textContent = formatTime((clock.duration * x) / width);
    hint.style.left = Math.min(width - 35, Math.max(35, x)) + "px";
    hint.hidden = false;
  });
  on(seek, "pointerleave", () => (hint.hidden = true));
  speed.value = String(clock.playbackRate);
  on(speed, "change", () => {
    player.setRate(Number(speed.value));
    if (!keyboard) dialog.focus({ preventScroll: true });
  });
  on(fullscreen, "click", toggleFullscreen);
  on(document, "fullscreenchange", renderFullscreen);
  on(clock, "live-intent-change", renderPlay);
  on(clock, "play", renderPlay);
  on(clock, "pause", () => {
    if (player.paused) flash("pause");
    renderPlay();
  });
  for (const name of [
    "durationchange",
    "timeupdate",
    "loadedmetadata",
    "seeked",
  ])
    on(clock, name, renderTime);

  on(video, "mousedown", (event) => {
    if (event.detail === 2) clearTimeout(clickTimer);
  });
  on(video, "click", (event) => {
    clearTimeout(clickTimer);
    if (event.detail < 2) clickTimer = setTimeout(togglePlay, 500);
  });
  on(video, "dblclick", () => {
    clearTimeout(clickTimer);
    toggleFullscreen();
  });
  on(
    dialog,
    "wheel",
    (event) => {
      if (event.ctrlKey || !event.deltaY || event.target?.matches?.("select"))
        return;
      event.preventDefault();
      event.stopPropagation();
      changeVolume(event.deltaY < 0 ? 5 : -5);
    },
    { passive: false },
  );

  for (const bar of [find(".live-header"), find(".live-controls")]) {
    on(bar, "pointerenter", () => {
      overPanel = true;
      reveal();
    });
    on(bar, "pointerleave", () => {
      overPanel = false;
      reveal();
    });
  }
  on(dialog, "pointermove", reveal);
  on(dialog, "live-mode-change", reveal);
  on(dialog, "click", (event) => {
    if (
      !mini() &&
      event.detail &&
      event.target.closest("button") &&
      !signal.aborted
    )
      dialog.focus({ preventScroll: true });
  });
  on(dialog, "pointerdown", (event) => {
    keyboard = false;
    dragging = event.target === seek || event.target === volume;
    reveal();
  });
  for (const name of ["pointerup", "pointercancel"])
    on(window, name, () => {
      if (dragging) {
        dragging = false;
        reveal();
      }
    });
  on(
    document,
    "keydown",
    (event) => {
      if (mini() && !dialog.contains(event.target)) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const key = event.key;
      if (key === "Tab") {
        keyboard = true;
        reveal();
        return;
      }
      if (event.defaultPrevented) return;
      if (
        (event.target?.matches?.("select") &&
          (key.startsWith("Arrow") || key === " " || /^[0-9]$/.test(key))) ||
        (event.target?.matches?.("input") && key.startsWith("Arrow")) ||
        (key === " " && event.target?.matches?.("button"))
      )
        return;
      const actions = {
        " ": togglePlay,
        ArrowLeft: () => jump(-10),
        ArrowRight: () => jump(10),
        ArrowDown: () => changeVolume(-5),
        ArrowUp: () => changeVolume(5),
        KeyM: toggleMute,
        KeyF: toggleFullscreen,
      };
      const action =
        actions[event.code] ??
        actions[key] ??
        actions["Key" + key.toUpperCase()];
      if (typeof action === "function") {
        if (!event.repeat || key.startsWith("Arrow")) action();
      } else if (/^[0-9]$/.test(key) && !seek.disabled) {
        player.seek((clock.duration * Number(key)) / 10);
        renderTime();
        flash("clock", formatTime(clock.currentTime));
      } else return;
      event.preventDefault();
      event.stopPropagation();
      reveal();
    },
    true,
  );

  signal.addEventListener("abort", () => {
    dialog.style.removeProperty("--live-ratio");
    clearTimeout(hideTimer);
    clearTimeout(feedbackTimer);
    clearTimeout(clickTimer);
    feedback.hidden = hint.hidden = true;
    dialog.classList.remove("is-idle");
  });
  renderTime();
  renderSound();
  renderPlay();
  renderFullscreen();
}
