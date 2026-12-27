import {
  QUALITY_PROFILE_DEFAULT,
  QUALITY_PROFILE_KEY,
} from "./features/settings/defaults.js";
import { extractHeight } from "./downloadQualityOptions.js";

export const PROFILE_VALUES = [
  "720p",
  "1080p",
  "1440p",
  "2160p",
  "best",
  "audio",
  "mp3",
];
export const SUBTITLE_VALUES = ["", "ru", "en"];
const SUBTITLE_KEY = "downloadProfileSubtitle";
export const PROFILE_CHANGE = "download:profile-change";

export function normalizeQualityProfile(value) {
  return PROFILE_VALUES.includes(value) ? value : QUALITY_PROFILE_DEFAULT;
}

export function readQualityProfile() {
  try {
    return normalizeQualityProfile(localStorage.getItem(QUALITY_PROFILE_KEY));
  } catch {
    return QUALITY_PROFILE_DEFAULT;
  }
}

export function readProfileSubtitle() {
  try {
    const lang = localStorage.getItem(SUBTITLE_KEY);
    return SUBTITLE_VALUES.includes(lang) ? lang : "";
  } catch {
    return "";
  }
}

export function saveProfile(value, subtitle = readProfileSubtitle()) {
  localStorage.setItem(QUALITY_PROFILE_KEY, normalizeQualityProfile(value));
  localStorage.setItem(
    SUBTITLE_KEY,
    SUBTITLE_VALUES.includes(subtitle) ? subtitle : "",
  );
  window.dispatchEvent(new CustomEvent(PROFILE_CHANGE));
}

export function readProfileIntent(value = readQualityProfile()) {
  const audio = value === "audio" || value === "mp3";
  const height = parseInt(value, 10) || 0;
  return {
    type: "profile-intent",
    profileMode: audio ? "audio-only" : "video-audio",
    targetHeight: height,
    audioOutput: value === "mp3" ? "mp3" : "source",
    downloadKind: audio ? "audio" : "video",
    label: height ? "MP4 · " + value : value === "mp3" ? "MP3" : value,
    ...(height && { outputContainer: "mp4" }),
  };
}

export function findDefaultVideo(options, targetHeight) {
  const videos = options.filter((option) => option.kind === "video");
  const heights = videos
    .map((option) => extractHeight(option.fmt))
    .filter(Boolean);
  if (!heights.length)
    return videos[0] || options.find((option) => option.kind === "none");
  const lower = heights.filter(
    (height) => !targetHeight || height <= targetHeight,
  );
  const height = lower.length ? Math.max(...lower) : Math.min(...heights);
  const matches = videos.filter(
    (option) => extractHeight(option.fmt) === height,
  );
  return (
    (targetHeight && matches.find((option) => option.fmt.ext === "mp4")) ||
    matches[0]
  );
}

export function describeHeightChange(targetHeight, actualHeight, t) {
  if (
    !targetHeight ||
    !actualHeight ||
    Number(targetHeight) === Number(actualHeight)
  )
    return "";
  return t("quality.profile.replaced", {
    requested: targetHeight,
    actual: actualHeight,
  });
}
