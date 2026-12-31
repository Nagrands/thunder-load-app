import { t } from "./i18n.js";

const KEY = "thunder.livePreview.quality";
const label = (stream) =>
  stream.height
    ? stream.height + "p" + (stream.fps || "")
    : t("input.url.preview.auto");
const same = (left, right) =>
  left.height === right.height && left.fps === right.fps;

function remember(stream) {
  try {
    if (!stream) localStorage.removeItem(KEY);
    else
      localStorage.setItem(
        KEY,
        JSON.stringify({ height: stream.height, fps: stream.fps }),
      );
  } catch {}
}

export function qualityOrder(list, wanted) {
  // Equal resolution first, then lower resolutions, then the nearest higher.
  function rank(item) {
    return item.height > wanted.height ? item.height : -item.height;
  }
  const fpsDistance = (item) =>
    wanted.fps ? Math.abs((item.fps || 0) - wanted.fps) : item.fps || 0;
  return [...list].sort(
    (a, b) => rank(a) - rank(b) || fpsDistance(a) - fpsDistance(b),
  );
}

export function initialStream(preview) {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (saved?.height && preview.qualities?.length)
      return qualityOrder(preview.qualities, saved)[0];
  } catch {}
  return preview;
}

export function clearTracks(video, audio) {
  for (const media of [video, audio]) {
    media.pause();
    media.removeAttribute("src");
    media.querySelector("source")?.removeAttribute("src");
    media.load();
  }
}

// Prepare detached, muted elements. Ownership moves to the dialog only once
// both tracks can play at the new position.
function prepare(stream, position, signal) {
  const video = document.createElement("video");
  video.playsInline = true;
  const source = document.createElement("source");
  video.append(source);
  const audio = document.createElement("audio");
  audio.hidden = true;
  const tracks = stream.audioSrc ? [video, audio] : [video];
  return new Promise((resolve) => {
    const listeners = new AbortController();
    const opts = { signal: listeners.signal };
    const timer = setTimeout(() => finish(false), 15000);
    function finish(ok) {
      if (listeners.signal.aborted) return;
      clearTimeout(timer);
      listeners.abort();
      if (!ok) clearTracks(video, audio);
      resolve(ok ? { video, audio, source } : null);
    }
    function check() {
      if (!tracks.every((m) => m.readyState >= 3 && !m.seeking)) return;
      // A seek during preloading can move the target outside the buffer.
      const time = position();
      for (const media of tracks) {
        if (Math.abs(media.currentTime - time) < 0.25 || !media.buffered.length)
          continue;
        let buffered = false;
        for (let i = 0; i < media.buffered.length; i++) {
          if (media.buffered.start(i) <= time && media.buffered.end(i) >= time)
            buffered = true;
        }
        if (!buffered && time < media.duration) {
          media.currentTime = time;
          return;
        }
      }
      finish(true);
    }
    signal.addEventListener("abort", () => finish(false), opts);
    source.addEventListener("error", () => finish(false), opts);
    for (const media of tracks) {
      media.muted = true;
      media.preload = "auto";
      media.addEventListener("error", () => finish(false), opts);
      media.addEventListener(
        "loadedmetadata",
        () => {
          const time = position();
          if (time > 0) media.currentTime = time;
        },
        opts,
      );
      media.addEventListener("canplay", check, opts);
      media.addEventListener("seeked", check, opts);
    }
    if (stream.mime) source.type = stream.mime;
    source.src = stream.src;
    video.load();
    if (stream.audioSrc) {
      audio.src = stream.audioSrc;
      audio.load();
    }
  });
}

export function bindQuality({
  dialog,
  preview,
  active,
  position,
  replace,
  refresh,
  signal,
}) {
  const select = dialog.querySelector("#preview-live-quality");
  const status = dialog.querySelector(".live-status");
  const error = dialog.querySelector(".live-error");
  const choose = dialog.querySelector("#preview-live-choose");
  const retry = dialog.querySelector("#preview-live-retry");
  let pending;
  let noticeTimer;
  let automatic = active === preview;
  let failed = false;
  let recovering = false;
  let attempted = new Set();
  let refreshed = false;

  function menu() {
    const list = preview.qualities || [];
    select.hidden = !list.length;
    choose.hidden = select.hidden;
    select.replaceChildren(new Option(t("input.url.preview.auto"), "auto"));
    const sorted = [...list].sort(
      (a, b) => b.height - a.height || b.fps - a.fps,
    );
    for (const item of sorted) select.add(new Option(label(item), label(item)));
    select.value =
      !automatic && list.some((s) => same(s, active)) ? label(active) : "auto";
    select.title = label(active);
  }

  function notify(message, temporary = false) {
    clearTimeout(noticeTimer);
    status.hidden = !message;
    status.textContent = message;
    if (temporary) noticeTimer = setTimeout(() => (status.hidden = true), 2400);
  }

  async function change(wanted, manual = false) {
    pending?.abort();
    pending = new AbortController();
    const request = pending.signal;
    if (manual) {
      attempted = new Set();
      refreshed = false;
    }
    error.hidden = true;
    recovering = failed;
    if (
      !failed &&
      active.src === wanted.src &&
      active.audioSrc === wanted.audioSrc
    ) {
      automatic = wanted === preview;
      menu();
      notify("");
      return;
    }
    notify(t("input.url.preview.preparing"));
    let target = wanted;
    while (target && !request.aborted) {
      const pair = await prepare(target, position, request);
      if (request.aborted) {
        if (pair) clearTracks(pair.video, pair.audio);
        return;
      }
      if (pair) {
        automatic = manual && wanted === preview && target === wanted;
        active = target;
        failed = false;
        recovering = false;
        menu();
        replace(pair, target);
        notify(
          t("input.url.preview.switched", { quality: label(target) }),
          true,
        );
        return;
      }
      attempted.add(label(target));
      if (!refreshed) {
        refreshed = true;
        const fresh = await refresh(request);
        if (request.aborted) return;
        if (fresh) {
          preview = fresh;
          menu();
          const exact = fresh.qualities?.find((item) => same(item, target));
          target = exact || (same(fresh, target) ? fresh : null);
          if (target) continue;
        }
      }
      if (!failed) break;
      target = lower(wanted);
    }
    if (request.aborted) return;
    recovering = false;
    menu();
    notify(failed ? "" : t("input.url.preview.unchanged"), true);
    if (failed) {
      error.hidden = false;
      dialog.classList.remove("is-idle");
      if (!dialog.parentElement.classList.contains("is-mini")) retry.focus();
    }
  }

  function lower(from) {
    return qualityOrder(preview.qualities || [], from).find(
      (item) => item.height <= from.height && !attempted.has(label(item)),
    );
  }

  async function recover(manual = false) {
    if (recovering) return;
    failed = true;
    recovering = true;
    pending?.abort();
    pending = new AbortController();
    const request = pending.signal;
    if (manual) {
      refreshed = false;
      attempted.clear();
    }
    attempted.add(label(active));
    error.hidden = true;
    notify(t("input.url.preview.preparing"));
    let target;
    if (!refreshed) {
      refreshed = true;
      const fresh = await refresh(request);
      if (request.aborted) return;
      if (fresh) {
        preview = fresh;
        target =
          fresh.qualities?.find((s) => same(s, active)) ||
          (same(fresh, active) ? fresh : null);
      }
      if (!target && manual) target = active;
    }
    await change(target || lower(active));
  }

  select.addEventListener(
    "change",
    () => {
      const choice = preview.qualities?.find((s) => label(s) === select.value);
      remember(choice);
      void change(choice || preview, true);
    },
    { signal },
  );
  retry.addEventListener("click", () => void recover(true), { signal });
  choose.addEventListener(
    "click",
    () => {
      select.focus();
      try {
        select.showPicker?.();
      } catch {}
    },
    { signal },
  );
  signal.addEventListener("abort", () => {
    pending?.abort();
    clearTimeout(noticeTimer);
    status.hidden = error.hidden = true;
  });
  menu();
  return { recover };
}
