jest.mock("../i18n.js", () => ({
  t: (key, params = {}) => {
    const values = {
      "settings.search.empty": "Ничего не найдено",
      "settings.search.count": `Найдено настроек: ${params.count}`,
    };
    return values[key] || key;
  },
}));

import {
  __test,
  initSettingsSearch,
} from "../features/settings/settingsSearch.js";

function buildDom() {
  document.body.innerHTML = `
    <div id="settings-modal">
      <div id="settings-search" class="settings-search">
        <input
          id="settings-search-input"
          role="combobox"
          aria-expanded="false"
          aria-controls="settings-search-results"
        />
        <button id="settings-search-clear" type="button" hidden></button>
        <div id="settings-search-results" role="listbox" hidden></div>
        <div id="settings-search-live"></div>
      </div>
      <button id="general-tab">Общие</button>
      <button id="appearance-tab">Внешний вид</button>
      <div
        id="general-settings"
        class="tab-pane"
        aria-labelledby="general-tab"
      >
        <section
          id="startup-card"
          class="settings-card"
          data-settings-search-item
          data-settings-search-id="startup"
        >
          <h3 class="settings-card__title">Автозапуск</h3>
          <p class="settings-card__desc">Запускать Thunder при входе.</p>
        </section>
      </div>
      <div
        id="appearance-settings"
        class="tab-pane"
        aria-labelledby="appearance-tab"
      >
        <details id="appearance-details">
          <div
            id="background-control"
            class="settings-control"
            data-settings-search-item
            data-settings-search-id="background"
          >
            <input id="background-input" type="checkbox" />
            <label for="background-input">
              <span class="settings-choice__meta">
                <strong>Фоновое воспроизведение</strong>
                <small>Продолжать воспроизведение вне вкладки.</small>
              </span>
            </label>
          </div>
        </details>
      </div>
    </div>
  `;
  Element.prototype.scrollIntoView = jest.fn();
  window.requestAnimationFrame = (callback) => callback();
  window.matchMedia = jest.fn(() => ({ matches: true }));
}

describe("settingsSearch", () => {
  let controller;
  let activateCategory;

  beforeEach(() => {
    buildDom();
    activateCategory = jest.fn();
    controller = initSettingsSearch({
      root: document.getElementById("settings-modal"),
      activateCategory,
    });
  });

  afterEach(() => {
    controller?.dispose();
  });

  test("keeps sidebar search visible when dismissing a query", () => {
    const panel = document.querySelector("#settings-search");
    const input = panel.querySelector("input");
    input.value = "FFmpeg";
    input.dispatchEvent(new Event("input"));
    expect(controller.isOpen()).toBe(true);
    controller.collapse({ restore: true });
    expect(panel.hidden).toBe(false);
    expect(document.activeElement).toBe(input);
    expect(controller.isOpen()).toBe(false);
  });

  test("searches localized titles and descriptions across categories", () => {
    const input = document.getElementById("settings-search-input");
    input.value = "воспроизведение";
    input.dispatchEvent(new Event("input", { bubbles: true }));

    const options = document.querySelectorAll(".settings-search-result");
    expect(options).toHaveLength(1);
    expect(options[0].textContent).toContain("Фоновое воспроизведение");
    expect(options[0].textContent).toContain("Внешний вид");
    expect(input.getAttribute("aria-expanded")).toBe("true");
  });

  test("supports keyboard selection and opens the target details element", () => {
    const input = document.getElementById("settings-search-input");
    input.value = "фоновое";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
    );

    expect(activateCategory).toHaveBeenCalledWith("appearance-settings");
    expect(document.getElementById("appearance-details").open).toBe(true);
    expect(document.activeElement.id).toBe("background-input");
    expect(
      document
        .getElementById("background-control")
        .classList.contains("is-search-target"),
    ).toBe(true);
  });

  test("Escape closes results without clearing the query", () => {
    const input = document.getElementById("settings-search-input");
    input.value = "запуск";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );

    expect(document.getElementById("settings-search-results").hidden).toBe(
      true,
    );
    expect(input.value).toBe("запуск");
  });

  test("rebuilds the localized index on i18n changes", () => {
    const title = document.querySelector("#startup-card h3");
    title.textContent = "Launch automatically";
    window.dispatchEvent(new CustomEvent("i18n:changed"));

    const input = document.getElementById("settings-search-input");
    input.value = "launch";
    input.dispatchEvent(new Event("input", { bubbles: true }));

    expect(document.querySelectorAll(".settings-search-result")).toHaveLength(
      1,
    );
  });

  test("focuses search and clears stale results", () => {
    controller.open();
    const input = document.querySelector("#settings-search-input");
    expect(document.activeElement).toBe(input);
    input.value = "missing";
    input.dispatchEvent(new Event("input"));
    expect(
      document.querySelector(".settings-search-results__empty"),
    ).not.toBeNull();
    controller.collapse({ restore: true });
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe("");
    expect(controller.isOpen()).toBe(false);
  });

  test("finds the precise dynamic scheduler field inside a closed group", () => {
    const group = document.querySelector("details");
    group.innerHTML =
      '<div class="settings-control"><label data-settings-search-item><span>Metadata</span><select></select></label><label data-settings-search-item><span>FFmpeg</span><select id="ff"></select></label></div>';
    controller.open();
    const input = document.querySelector("#settings-search-input");
    input.value = "ffmpeg";
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(controller.isOpen()).toBe(false);
    expect(group.open).toBe(true);
    expect(document.activeElement.id).toBe("ff");
  });

  test("routes hidden cookie fields to their source selector without changing it", () => {
    const group = document.querySelector("details");
    group.innerHTML =
      '<button id="settings-ytdlp-cookies-mode-trigger">Off</button><div class="settings-control settings-cookies-row" hidden><label><span>cookies.txt</span><button>Pick file</button></label></div>';
    const mode = group.querySelector("button");
    const onClick = jest.fn();
    mode.addEventListener("click", onClick);
    controller.open();
    const input = document.querySelector("#settings-search-input");
    input.value = "cookies.txt";
    input.dispatchEvent(new Event("input"));
    document.querySelector(".settings-search-result").click();
    expect(group.open).toBe(true);
    expect(document.activeElement).toBe(mode);
    expect(onClick).not.toHaveBeenCalled();
  });

  test("creates highlights as text nodes without interpreting markup", () => {
    const root = document.createElement("strong");
    __test.appendHighlightedText(root, "<img src=x> Setting", "setting");

    expect(root.querySelector("img")).toBeNull();
    expect(root.querySelector("mark")?.textContent).toBe("Setting");
    expect(root.textContent).toBe("<img src=x> Setting");
  });
});
