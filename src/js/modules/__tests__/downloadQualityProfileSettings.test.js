import { initDownloadQualityProfileSettings } from "../features/settings/downloadQualityProfileSettings.js";
import {
  findDefaultVideo,
  readQualityProfile,
  readProfileIntent,
  readProfileSubtitle,
} from "../downloadProfile.js";

describe("persistent download profiles", () => {
  let runtime;
  beforeEach(() => {
    localStorage.clear();
    document.body.innerHTML =
      '<select id="downloader-profile"></select><select id="downloader-profile-subtitles"></select><div data-profile-group="video"></div><div data-profile-group="audio"></div><div data-profile-group="subtitles"></div><strong id="downloader-profile-name"></strong>';
    window.electron = {
      on: jest.fn(),
      invoke: jest.fn().mockResolvedValue(null),
    };
    runtime = initDownloadQualityProfileSettings();
  });
  afterEach(() => runtime.destroy());
  it("keeps quality and subtitle choices in sync across changes", () => {
    const choices = document.querySelectorAll("[data-profile-group] input");
    expect(choices).toHaveLength(10);
    choices[2].click();
    choices[8].click();
    expect(readQualityProfile()).toBe("1440p");
    expect(readProfileSubtitle()).toBe("ru");
    expect(choices[2].checked).toBe(true);
    expect(choices[8].checked).toBe(true);
    choices[6].click();
    expect(readQualityProfile()).toBe("mp3");
    expect(choices[2].checked).toBe(false);
  });
  it.each(["remember", "invalid", ""])("migrates %s to 1080p", (value) => {
    localStorage.setItem("downloadQualityProfile", value);
    localStorage.setItem("downloadLastQuality", "MP3");
    runtime.refresh();
    expect(readQualityProfile()).toBe("1080p");
    expect(document.querySelector("strong").textContent).toBe("MP4 · 1080p");
  });
  it("preserves audio on settings refresh and stores subtitle preferences separately", () => {
    localStorage.setItem("downloadQualityProfile", "audio");
    window.__thunder_open_settings_handlers__.get("download-quality-profile")();
    expect(document.querySelector("select").value).toBe("audio");
    const sub = document.querySelector("#downloader-profile-subtitles");
    sub.value = "ru";
    sub.dispatchEvent(new Event("change"));
    expect(readProfileSubtitle()).toBe("ru");
    expect(readProfileIntent().profileMode).toBe("audio-only");
  });
  it("does not duplicate listeners after initialization", () => {
    runtime = initDownloadQualityProfileSettings();
    const select = document.querySelector("select");
    select.value = "mp3";
    select.dispatchEvent(new Event("change"));
    expect(readProfileIntent().audioOutput).toBe("mp3");
    expect(window.electron.invoke).toHaveBeenCalledTimes(1);
  });
  it("handles absent controls and desktop bridge", () => {
    document.body.replaceChildren();
    delete window.electron;
    runtime = initDownloadQualityProfileSettings();
    expect(runtime.refresh).not.toThrow();
  });
  it.each([
    [1080, 1080],
    [1000, 720],
    [360, 720],
    [0, 1440],
  ])("chooses the expected resolution for %s", (target, actual) => {
    const options = [1440, 720, 1080].map((height) => ({
      kind: "video",
      fmt: { height, ext: "mp4" },
    }));
    expect(findDefaultVideo(options, target).fmt.height).toBe(actual);
  });
});
