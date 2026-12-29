const MAX_DRIFT_SECONDS = 0.12;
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

export function createLivePlayback(video, audio, options, signal) {
  // In split streams audio is the clock. Never unmute the video track.
  const clock = audio || video;
  const tracks = audio ? [video, audio] : [video];
  const sound = readSound();
  let playId = 0;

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

  function seek(time) {
    if (!Number.isFinite(time)) return;
    const end = Number.isFinite(clock.duration) ? clock.duration : Infinity;
    const target = Math.max(0, Math.min(time, end));
    for (const track of tracks) track.currentTime = target;
  }

  function pause() {
    playId++;
    tracks.forEach((track) => track.pause());
  }

  async function play() {
    const id = ++playId;
    try {
      // Start both within the same user activation, before awaiting either.
      await Promise.all(tracks.map((track) => track.play()));
    } catch {
      if (!signal.aborted && id === playId) pause();
    }
  }

  if (audio) {
    const alignVideo = () => {
      // During initial load either track can still report zero. Do not
      // overwrite a pending resume seek or interrupt decoding a new frame.
      if (
        !video.readyState ||
        !audio.readyState ||
        video.seeking ||
        audio.seeking
      )
        return;
      if (Math.abs(video.currentTime - audio.currentTime) > MAX_DRIFT_SECONDS)
        video.currentTime = audio.currentTime;
    };
    audio.addEventListener("timeupdate", alignVideo, { signal });
    audio.addEventListener("seeked", alignVideo, { signal });
    for (const track of tracks) {
      track.addEventListener(
        "pause",
        () => {
          if (track.paused && tracks.some((other) => !other.paused)) pause();
        },
        { signal },
      );
    }
  }

  video.defaultMuted = Boolean(audio);
  video.muted = Boolean(audio);
  setSound(sound.volume, sound.muted, false);
  setRate(options.resumeRate ?? 1);
  if (options.resumeTime > 0) seek(options.resumeTime);
  return { clock, play, pause, seek, setRate, setSound };
}
