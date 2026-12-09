const SNOWFLAKE_GLYPHS = ["❄", "❅", "❆"];
const SPEED_CHANGE_MIN_MS = 4500;
const SPEED_CHANGE_MAX_MS = 9000;
const SNOWFLAKE_MIN_COUNT = 12;
const SNOWFLAKE_MAX_COUNT = 24;

let snowfallLayer = null;
let speedChangeTimer = null;
let effectsObserver = null;
let motionPreference = null;
let motionPreferenceHandler = null;
let visibilityHandler = null;
let snowfallPaused = false;
const snowflakeAnimations = [];

function randomBetween(min, max) {
  return min + Math.random() * (max - min);
}

function prefersReducedMotion() {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function shouldShowSnowfall() {
  const root = document.documentElement;
  return (
    root.getAttribute("data-holiday-theme") === "active" &&
    !root.classList.contains("low-effects") &&
    !document.body.classList.contains("low-effects") &&
    !prefersReducedMotion() &&
    typeof HTMLElement.prototype.animate === "function"
  );
}

function createSnowflake(layer) {
  const flake = document.createElement("span");
  const duration = randomBetween(11000, 27000);
  const drift = randomBetween(-5, 5);
  const rotation = randomBetween(-360, 360);
  const baseSpeed = randomBetween(0.75, 1.25);

  flake.className = "holiday-snowfall__flake";
  flake.setAttribute("aria-hidden", "true");
  flake.textContent =
    SNOWFLAKE_GLYPHS[Math.floor(Math.random() * SNOWFLAKE_GLYPHS.length)];
  flake.style.left = `${randomBetween(0, 100)}%`;
  flake.style.fontSize = `${randomBetween(10, 19)}px`;
  flake.style.opacity = String(randomBetween(0.35, 0.82));
  layer.append(flake);

  const animation = flake.animate(
    [
      { transform: "translate3d(0, -24px, 0) rotate(0deg)" },
      {
        transform: `translate3d(${drift}vw, 110vh, 0) rotate(${rotation}deg)`,
      },
    ],
    {
      duration,
      delay: -Math.random() * duration,
      iterations: Infinity,
      easing: "linear",
    },
  );

  snowflakeAnimations.push({ animation, baseSpeed });
}

function scheduleSpeedChange() {
  clearTimeout(speedChangeTimer);
  const slowerWave = Math.random() < 0.5;
  const waveSpeed = slowerWave
    ? randomBetween(0.48, 0.72)
    : randomBetween(1.2, 1.62);

  snowflakeAnimations.forEach(({ animation, baseSpeed }) => {
    const individualVariation = randomBetween(0.78, 1.22);
    const playbackRate = baseSpeed * waveSpeed * individualVariation;
    if (typeof animation.updatePlaybackRate === "function") {
      animation.updatePlaybackRate(playbackRate);
    } else {
      animation.playbackRate = playbackRate;
    }
  });

  speedChangeTimer = setTimeout(
    scheduleSpeedChange,
    randomBetween(SPEED_CHANGE_MIN_MS, SPEED_CHANGE_MAX_MS),
  );
}

function pauseSnowfall() {
  if (!snowfallLayer || snowfallPaused) return;
  snowfallPaused = true;
  clearTimeout(speedChangeTimer);
  speedChangeTimer = null;
  snowflakeAnimations.forEach(({ animation }) => animation.pause());
}

function resumeSnowfall() {
  if (!snowfallLayer || !snowfallPaused) return;
  snowfallPaused = false;
  snowflakeAnimations.forEach(({ animation }) => animation.play());
  scheduleSpeedChange();
}

function handleVisibilityChange() {
  if (document.hidden) pauseSnowfall();
  else resumeSnowfall();
}

function startSnowfall() {
  if (snowfallLayer) return;

  const layer = document.createElement("div");
  layer.className = "holiday-snowfall";
  layer.setAttribute("aria-hidden", "true");
  document.body.append(layer);
  snowfallLayer = layer;

  const viewportArea = Math.max(1, window.innerWidth * window.innerHeight);
  const count = Math.min(
    SNOWFLAKE_MAX_COUNT,
    Math.max(SNOWFLAKE_MIN_COUNT, Math.round(viewportArea / 60000)),
  );
  for (let index = 0; index < count; index += 1) {
    createSnowflake(layer);
  }
  scheduleSpeedChange();
}

function stopSnowfall() {
  clearTimeout(speedChangeTimer);
  speedChangeTimer = null;
  snowflakeAnimations.forEach(({ animation }) => animation.cancel());
  snowflakeAnimations.length = 0;
  snowfallLayer?.remove();
  snowfallLayer = null;
  snowfallPaused = false;
}

function stopWatchingPreferences() {
  effectsObserver?.disconnect();
  effectsObserver = null;
  if (motionPreference && motionPreferenceHandler) {
    if (typeof motionPreference.removeEventListener === "function") {
      motionPreference.removeEventListener("change", motionPreferenceHandler);
    } else {
      motionPreference.removeListener?.(motionPreferenceHandler);
    }
  }
  motionPreference = null;
  motionPreferenceHandler = null;
  if (visibilityHandler) {
    document.removeEventListener("visibilitychange", visibilityHandler);
    visibilityHandler = null;
  }
}

function watchPreferences() {
  if (effectsObserver) return;

  effectsObserver = new MutationObserver(syncHolidaySnowfall);
  effectsObserver.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class", "data-holiday-theme"],
  });
  effectsObserver.observe(document.body, {
    attributes: true,
    attributeFilter: ["class"],
  });

  if (typeof window.matchMedia === "function") {
    motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
    motionPreferenceHandler = syncHolidaySnowfall;
    if (typeof motionPreference.addEventListener === "function") {
      motionPreference.addEventListener("change", motionPreferenceHandler);
    } else {
      motionPreference.addListener?.(motionPreferenceHandler);
    }
  }

  visibilityHandler = handleVisibilityChange;
  document.addEventListener("visibilitychange", visibilityHandler);
}

export function syncHolidaySnowfall() {
  if (
    document.documentElement.getAttribute("data-holiday-theme") !== "active"
  ) {
    stopSnowfall();
    stopWatchingPreferences();
    return;
  }

  watchPreferences();
  if (!shouldShowSnowfall()) {
    stopSnowfall();
    return;
  }

  startSnowfall();
  if (document.hidden) pauseSnowfall();
  else resumeSnowfall();
}

export function stopHolidaySnowfall() {
  stopSnowfall();
  stopWatchingPreferences();
}
