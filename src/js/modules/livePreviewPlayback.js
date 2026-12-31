const MAX_DRIFT_SECONDS = 0.12;
const SYNC_TOLERANCE_SECONDS = 0.016;
const MAX_RATE_CORRECTION = 0.04;
const SOUND_KEY = "thunder.livePreview.sound";

function readSound() {
  try {
    const saved = JSON.parse(localStorage.getItem(SOUND_KEY));
    if (
      Number.isFinite(saved?.volume) &&
      saved.volume >= 0 &&
      saved.volume <= 1
    )
      return { volume: saved.volume, muted: saved.muted === true };
  } catch {}
  return { volume: 1, muted: false };
}

export function createLivePlayback(video, audio, options, signal, onFailure) {
  // In split streams audio is the clock. Never unmute the video track.
  const clock = audio || video;
  const tracks = audio ? [video, audio] : [video];
  const sound = readSound();
  let playId = 0;
  let requestedPlay = false;
  let pending = Boolean(audio);
  let timeout;
  let failed = false;

  function setSound(volume, muted, persist = true) {
    sound.volume = Math.max(0, Math.min(1, volume));
    sound.muted = muted;
    clock.volume = sound.volume;
    clock.muted = muted;
    if (persist) {
      try {
        localStorage.setItem(SOUND_KEY, JSON.stringify(sound));
      } catch {}
    }
  }

  function setRate(rate) {
    if (!Number.isFinite(rate) || rate < 0.5 || rate > 2) return;
    for (const track of tracks) track.playbackRate = rate;
  }

  function clearWait() {
    pending = false;
    clearTimeout(timeout);
  }
  signal.addEventListener("abort", clearWait);

  function stopTracks() {
    playId++;
    if (audio) video.playbackRate = audio.playbackRate;
    tracks.forEach((track) => track.pause());
  }

  function setIntent(playing) {
    if (requestedPlay === playing) return;
    requestedPlay = playing;
    // A user command during buffering may not cause a native play/pause event.
    clock.dispatchEvent(new Event("live-intent-change"));
  }

  function pause() {
    setIntent(false);
    window.electron?.setLivePreviewPlaying?.(false);
    clearTimeout(timeout);
    stopTracks();
  }

  function fail() {
    if (failed || signal.aborted) return;
    failed = true;
    clearWait();
    // Preserve the last command for the replacement stream.
    window.electron?.setLivePreviewPlaying?.(false);
    stopTracks();
    onFailure();
  }

  async function startTracks() {
    const id = ++playId;
    try {
      await Promise.all(tracks.map((track) => track.play()));
    } catch {
      if (!signal.aborted && id === playId) pause();
    }
  }

  // Read the current state of both elements on every notification. A queued
  // seeked event from an earlier jump cannot release a still-seeking pair.
  function resumeIfReady() {
    if (!pending || !requestedPlay) return;
    if (tracks.some((track) => track.seeking || track.readyState < 3)) return;
    clearWait();
    return startTracks();
  }

  function holdPair() {
    pending = true;
    stopTracks();
  }

  function waitForPair() {
    clearTimeout(timeout);
    if (requestedPlay) timeout = setTimeout(fail, 15000);
    return resumeIfReady();
  }

  function seek(time) {
    if (!Number.isFinite(time) || failed) return;
    const end = Number.isFinite(clock.duration) ? clock.duration : Infinity;
    const target = Math.max(0, Math.min(time, end));
    if (audio) holdPair();
    for (const track of tracks) track.currentTime = target;
    if (!audio) return;
    if (target === end) {
      clearWait();
      pause();
    } else waitForPair();
  }

  function play() {
    if (failed) return;
    setIntent(true);
    window.electron?.setLivePreviewPlaying?.(true);
    return pending ? waitForPair() : startTracks();
  }

  for (const track of tracks) {
    track.addEventListener("error", fail, { signal });
    track.addEventListener(
      "pause",
      () => {
        if (track.paused && requestedPlay && !pending && !failed) pause();
      },
      { signal },
    );
    if (audio) {
      track.preload = "auto";
      // A short buffer may run out immediately after a seek. Ignore stale
      // notifications and the internal seek used for drift correction.
      track.addEventListener(
        "waiting",
        () => {
          if (
            pending ||
            failed ||
            !requestedPlay ||
            track.readyState >= 3 ||
            track.seeking ||
            track.ended
          )
            return;
          holdPair();
          waitForPair();
        },
        { signal },
      );
      for (const name of ["seeked", "canplay", "canplaythrough"])
        track.addEventListener(name, resumeIfReady, { signal });
    }
  }
  video.querySelector("source")?.addEventListener("error", fail, { signal });

  if (audio) {
    const alignVideo = () => {
      if (
        pending ||
        failed ||
        !requestedPlay ||
        !video.readyState ||
        !audio.readyState ||
        video.seeking ||
        audio.seeking
      )
        return;
      const drift = audio.currentTime - video.currentTime;
      const rate = audio.playbackRate;
      if (Math.abs(drift) > MAX_DRIFT_SECONDS) {
        video.playbackRate = rate;
        video.currentTime = audio.currentTime;
        return;
      }
      // Audio output can take a few frames to start. Ease the silent picture
      // back into sync without seeking again or changing the user's audio rate.
      const limit = rate * MAX_RATE_CORRECTION;
      const correction =
        Math.abs(drift) <= SYNC_TOLERANCE_SECONDS
          ? 0
          : Math.max(-limit, Math.min(limit, drift));
      video.playbackRate = rate + correction;
    };
    audio.addEventListener("timeupdate", alignVideo, { signal });
  }

  video.defaultMuted = Boolean(audio);
  video.muted = Boolean(audio);
  setSound(sound.volume, options.muted ?? sound.muted, false);
  setRate(options.resumeRate ?? 1);
  if (options.resumeTime > 0) seek(options.resumeTime);
  return {
    clock,
    play,
    pause,
    seek,
    setRate,
    setSound,
    get paused() {
      return !requestedPlay;
    },
  };
}
