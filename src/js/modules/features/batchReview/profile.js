import {
  buildCompactPayload,
  buildCompactQualityOptions,
  buildSubtitleQualityOptions,
} from "../../downloadQualityOptions.js";
import {
  describeHeightChange,
  findDefaultVideo,
  readProfileIntent,
  readQualityProfile,
  readProfileSubtitle,
} from "../../downloadProfile.js";
import { t } from "../../i18n.js";

function initialProfile() {
  return { quality: readQualityProfile(), subtitles: readProfileSubtitle() };
}

function commonMedia({ quality }) {
  return readProfileIntent(quality);
}

function sharedSubtitles({ subtitles }) {
  if (!subtitles) return [];
  return [
    buildSubtitleQualityOptions({ subtitles: [{ lang: subtitles }] }, t)[1]
      .payload,
  ];
}

function createEditor(info) {
  const { videoOptions, audioOptions } = buildCompactQualityOptions(info, t, {
    includeMuxed: true,
  });
  return {
    status: "ready",
    info,
    videoOptions,
    audioOptions,
    subtitleOptions: buildSubtitleQualityOptions(info, t),
  };
}

// Keep the user's explicit choices separate from defaults computed for this
// link. In particular "subtitle-off" is a choice, not a missing value.
function resolveItem(editor, overrides, profile) {
  const intent = commonMedia(profile);
  const audioOnly = intent.profileMode === "audio-only";
  const videoOptions = editor.videoOptions;
  const audioOptions = editor.audioOptions;
  const subtitleOptions = editor.subtitleOptions;
  const wantsMp3 = overrides.audio?.startsWith("audio-mp3-");
  const noVideo = videoOptions.find((option) => option.kind === "none");
  const combined = videoOptions.filter((option) => option.source === "muxed");
  const candidates =
    !audioOptions.some((option) => option.source === "audio-only") &&
    combined.length
      ? combined
      : videoOptions;
  const video =
    (wantsMp3 && noVideo) ||
    videoOptions.find((option) => option.id === overrides.video) ||
    (audioOnly ? noVideo : findDefaultVideo(candidates, intent.targetHeight)) ||
    noVideo;
  const muxed = video.source === "muxed";
  const noPicture = video.kind === "none";
  for (const option of audioOptions) {
    option.disabled = muxed
      ? option.kind !== "included" && option.source !== "mp3"
      : option.kind === "included" || (noPicture && option.kind === "none");
  }
  const audio =
    (muxed && audioOptions.find((option) => option.kind === "included")) ||
    audioOptions.find(
      (option) => !option.disabled && option.id === overrides.audio,
    ) ||
    (noPicture &&
      intent.audioOutput === "mp3" &&
      audioOptions.find((option) => option.source === "mp3")) ||
    audioOptions.find((option) => !option.disabled) ||
    audioOptions[0];
  const subtitle =
    subtitleOptions.find((option) => option.id === overrides.subtitles) ||
    subtitleOptions.find(
      (option) => option.payload?.subtitleLang === profile.subtitles,
    ) ||
    subtitleOptions[0];
  const customMedia = Boolean(overrides.video || overrides.audio);
  const payload =
    customMedia &&
    buildCompactPayload({ videoOption: video, audioOption: audio, t });
  if (payload?.type === "pair" && intent.outputContainer)
    payload.outputContainer = intent.outputContainer;
  editor.selected = {
    videoId: video.id,
    audioId: audio.id,
    subtitleId: subtitle.id,
  };
  editor.customized = Object.keys(overrides).length > 0;
  editor.warning = [
    !overrides.video &&
      !noPicture &&
      describeHeightChange(intent.targetHeight, video.fmt?.height, t),
    !overrides.subtitles &&
      profile.subtitles &&
      !subtitle.payload &&
      t("quality.profile.noSubtitle", {
        lang: profile.subtitles.toUpperCase(),
      }),
  ]
    .filter(Boolean)
    .join(" ");
  return {
    mediaPayload: payload || intent,
    subtitlePayloads: subtitle.payload ? [subtitle.payload] : [],
  };
}

export {
  initialProfile,
  commonMedia,
  sharedSubtitles,
  createEditor,
  resolveItem,
};
