/** @jest-environment jsdom */

import renderDownloader from "../views/downloaderView.js";

const buildWrapper = () => {
  const wrapper = document.createElement("div");
  wrapper.id = "downloader-view";
  wrapper.innerHTML = `
    <header>
      <div class="input-container">
        <div class="url-entry-shell">
          <div class="url-input-wrapper url-input-wrapper--downloader">
          </div>
        </div>
      </div>
    </header>
    <section class="downloads-toolbar" aria-label="Quick access">
      <div class="downloads-toolbar__title"><strong>Downloads</strong></div>
      <div class="downloads-toolbar__actions">
      <button id="open-last-video"></button>
      <button id="open-folder"></button>
      </div>
    </section>
    <div id="download-queue-info" class="download-queue-info hidden">
      <button id="queue-start-button"></button>
      <button id="queue-pause-button"></button>
      <button id="queue-clear-button"></button>
    </div>
    <div id="queue-start-indicator" class="queue-start-indicator hidden"></div>
    <section id="history-container">
      <div class="history-toolbar"></div>
      <div id="history"></div>
    </section>
  `;
  document.body.appendChild(wrapper);

  return { wrapper };
};

describe("downloaderView Pulse", () => {
  beforeEach(() => {
    document.body.innerHTML = "";
    localStorage.clear();
  });

  test("moves the same preview under the URL and collapses options for a new link", () => {
    const { wrapper } = buildWrapper();
    const card = document.createElement("section");
    card.id = "preview-card";
    card.innerHTML =
      '<button id="pulse-format" aria-expanded="false"></button>';
    wrapper.querySelector("header").prepend(card);
    const input = document.createElement("input");
    input.id = "url";
    wrapper.querySelector(".url-input-wrapper").append(input);
    renderDownloader(wrapper);
    expect(input.nextElementSibling).toBe(card);
    const button = card.querySelector("button");
    button.click();
    expect(button.getAttribute("aria-expanded")).toBe("true");
    input.dispatchEvent(new Event("input"));
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(card.classList.contains("is-expanded")).toBe(false);
  });

  test("the split menu forwards a single start and keeps enqueue separate", () => {
    const { wrapper } = buildWrapper();
    wrapper
      .querySelector("header")
      .insertAdjacentHTML(
        "beforeend",
        '<button id="download-button"></button><div id="download-menu"><button id="download-now"></button><button id="enqueue-button"></button></div>',
      );
    renderDownloader(wrapper);
    const menu = wrapper.querySelector("#download-menu");
    menu.hidePopover = jest.fn();
    const start = wrapper.querySelector("#download-button");
    const clicked = jest.fn();
    start.addEventListener("click", clicked);
    menu.querySelector("#download-now").click();
    menu.querySelector("#enqueue-button").click();
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(menu.hidePopover).toHaveBeenCalledTimes(2);
    start.disabled = true;
    menu.dispatchEvent(new Event("beforetoggle"));
    expect(menu.querySelector("#download-now").disabled).toBe(true);
  });

  test("builds an adaptive deck with integrated quick access and preserved ids", () => {
    const { wrapper } = buildWrapper();

    renderDownloader(wrapper);

    const header = wrapper.querySelector(".downloader-shell-header");
    const meta = wrapper.querySelector(".downloader-shell-header__meta");
    expect(header).not.toBeNull();
    expect(wrapper.querySelector(".downloader-hero")).toBeNull();
    expect(meta?.querySelector("#downloader-job-summary")).not.toBeNull();
    expect(meta?.querySelector("#dl-tools-status")).toBeNull();
    expect(
      wrapper.querySelector("#downloader-job-summary-title")?.textContent,
    ).toBeTruthy();
    expect(
      wrapper.querySelector("#downloader-job-summary-meta"),
    ).not.toBeNull();
    expect(wrapper.querySelector("#inspect-last-video")).toBeNull();
    expect(
      wrapper.querySelector("#downloader-media-inspector-slot"),
    ).toBeNull();
    const queueInfo = wrapper.querySelector(
      ".pulse-deck > #download-queue-info",
    );
    expect(
      wrapper.querySelector(".wg-glass > .downloads-toolbar"),
    ).not.toBeNull();
    expect(
      wrapper.querySelector(".wg-glass > #queue-start-indicator"),
    ).not.toBeNull();
    expect(queueInfo.nextElementSibling.id).toBe("history-container");
    expect(queueInfo.querySelector("#queue-start-button")).not.toBeNull();
    expect(queueInfo.querySelector("#queue-pause-button")).not.toBeNull();
    expect(queueInfo.querySelector("#queue-clear-button")).not.toBeNull();
    expect(
      wrapper.querySelector(".wg-glass > #download-queue-info"),
    ).toBeNull();
    expect(
      wrapper.querySelector(".downloads-toolbar").getAttribute("aria-label"),
    ).toBe("Quick access");
    expect(
      wrapper.querySelector(".downloads-toolbar #open-last-video"),
    ).not.toBeNull();
    expect(
      wrapper.querySelector(".downloads-toolbar #open-folder"),
    ).not.toBeNull();
    expect(wrapper.querySelector(".downloader-breadcrumbs")).toBeNull();
  });
});
