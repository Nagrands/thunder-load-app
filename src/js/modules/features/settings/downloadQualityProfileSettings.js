import { t } from "../../i18n.js";
import {
  PROFILE_CHANGE,
  PROFILE_VALUES,
  SUBTITLE_VALUES,
  readQualityProfile,
  readProfileSubtitle,
  saveProfile,
} from "../../downloadProfile.js";
import { onOpenSettings } from "./openSettingsBus.js";

let controller;

function populate(select, values, names) {
  if (!select) return;
  select.replaceChildren(
    ...values.map((value) => {
      const option = document.createElement("option");
      option.value = value;
      const key = names[value];
      if (key) option.dataset.i18n = key;
      option.textContent = key ? t(key) : "MP4 · " + value;
      return option;
    }),
  );
}

export function initDownloadQualityProfileSettings() {
  controller?.destroy();
  const abort = new AbortController();
  const { signal } = abort;
  const profiles = document.querySelectorAll(
    "#quality-profile-select, #downloader-profile",
  );
  const subtitles = document.querySelectorAll(
    "#quality-profile-subtitles, #downloader-profile-subtitles",
  );
  const name = document.getElementById("downloader-profile-name");

  const choices = [];
  function addChoices(select, groupFor) {
    if (!select) return;
    const groups = new Set();
    for (const option of select.options) {
      const group = document.querySelector(
        '[data-profile-group="' + groupFor(option.value) + '"]',
      );
      if (!group) continue;
      if (!groups.has(group)) {
        groups.add(group);
        group.replaceChildren();
      }
      const label = document.createElement("label");
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = select.id + "-choice";
      radio.value = option.value;
      const title = document.createElement("span");
      if (group.dataset.profileGroup === "subtitles" && option.value) {
        title.textContent = option.value.toUpperCase();
      } else {
        title.textContent = option.textContent;
        if (option.dataset.i18n) title.dataset.i18n = option.dataset.i18n;
      }
      radio.addEventListener(
        "change",
        () => {
          select.value = radio.value;
          select.dispatchEvent(new Event("change"));
        },
        { signal },
      );
      choices.push({ radio, select });
      label.append(radio, title);
      group.append(label);
    }
  }

  function refresh() {
    const current = readQualityProfile();
    profiles.forEach((select) => {
      select.value = current;
    });
    subtitles.forEach((select) => {
      select.value = readProfileSubtitle();
    });
    for (const { radio, select } of choices)
      radio.checked = radio.value === select.value;
    if (name) {
      const option = profiles[0]?.selectedOptions[0];
      name.textContent = option?.textContent || current;
      if (option?.dataset.i18n) name.dataset.i18n = option.dataset.i18n;
      else delete name.dataset.i18n;
    }
  }

  function commit(value, lang) {
    try {
      saveProfile(value, lang);
      window.electron
        ?.invoke?.("toast", t("settings.qualityProfile.saved"), "success")
        ?.catch?.(() => {});
    } catch {
      refresh();
      window.electron
        ?.invoke?.("toast", t("quality.profile.failed"), "error")
        ?.catch?.(() => {});
    }
  }
  profiles.forEach((select) => {
    populate(select, PROFILE_VALUES, {
      best: "quality.profile.best",
      audio: "settings.downloader.profile.summary.audio.title",
      mp3: "quality.label.audioMp3",
    });
    select.addEventListener(
      "change",
      () => commit(select.value, readProfileSubtitle()),
      { signal },
    );
  });
  subtitles.forEach((select) => {
    populate(select, SUBTITLE_VALUES, {
      "": "quality.quick.subtitlesOff",
      ru: "quality.profile.ru",
      en: "quality.profile.en",
    });
    select.addEventListener(
      "change",
      () => commit(readQualityProfile(), select.value),
      { signal },
    );
  });
  addChoices(document.getElementById("downloader-profile"), (value) =>
    ["audio", "mp3"].includes(value) ? "audio" : "video",
  );
  addChoices(
    document.getElementById("downloader-profile-subtitles"),
    () => "subtitles",
  );
  refresh();
  window.addEventListener(PROFILE_CHANGE, refresh, { signal });
  onOpenSettings("download-quality-profile", refresh);
  controller = { refresh, destroy: () => abort.abort() };
  return controller;
}
