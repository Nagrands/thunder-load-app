import { enabled, BACKGROUND_KEY } from "./updateScheduler.js";
import { t } from "../i18n.js";
import { TOOL_DEFINITIONS } from "./model.js";
import { createToolRow } from "./row.js";
import { createButton, createIcon } from "./controls.js";
export function renderSkeleton(section) {
  section.replaceChildren();

  const page = document.createElement("div");
  page.id = "tools-panel";
  page.className = "dependency-manager";
  page.dataset.summaryState = "not_checked";

  const live = document.createElement("div");
  live.className = "tools-sr-only";
  live.id = "tools-live-status";
  live.setAttribute("role", "status");
  live.setAttribute("aria-live", "polite");
  live.setAttribute("aria-atomic", "true");

  const header = document.createElement("header");
  header.className = "dependency-manager__header";
  const heading = document.createElement("div");
  heading.className = "dependency-manager__heading";
  const mark = document.createElement("span");
  mark.className = "dependency-manager__heading-icon";
  mark.appendChild(createIcon("fa-solid fa-download"));
  const headingCopy = document.createElement("div");
  const title = document.createElement("h2");
  title.dataset.i18n = "tools.dependencies.title";
  title.textContent = t("tools.dependencies.title");
  const description = document.createElement("p");
  description.dataset.i18n = "tools.dependencies.description";
  description.textContent = t("tools.dependencies.description");
  headingCopy.append(title, description);
  heading.append(mark, headingCopy);
  const checkButton = createButton({
    id: "tools-check-btn",
    className: "dependency-manager__check",
    icon: "fa-solid fa-rotate",
    labelKey: "tools.button.check",
    titleKey: "tools.button.checkTooltip",
  });
  header.append(heading, checkButton);

  const summary = document.createElement("section");
  summary.className = "dependency-summary";
  summary.setAttribute("aria-labelledby", "tools-summary-title");
  const summaryIcon = document.createElement("span");
  summaryIcon.id = "tools-summary-icon";
  summaryIcon.className = "dependency-summary__icon";
  summaryIcon.appendChild(createIcon("fa-solid fa-circle-minus"));
  const summaryCopy = document.createElement("div");
  summaryCopy.className = "dependency-summary__copy";
  const summaryTitle = document.createElement("h3");
  summaryTitle.id = "tools-summary-title";
  const summaryDescription = document.createElement("p");
  summaryDescription.id = "tools-summary-description";
  summaryCopy.append(summaryTitle, summaryDescription);
  const checked = document.createElement("div");
  checked.className = "dependency-summary__checked";
  const checkedLabel = document.createElement("span");
  checkedLabel.dataset.i18n = "tools.summary.lastChecked";
  checkedLabel.textContent = t("tools.summary.lastChecked");
  const checkedValue = document.createElement("strong");
  checkedValue.id = "tools-last-checked";
  checked.append(checkedLabel, checkedValue);
  const badge = document.createElement("span");
  badge.id = "tools-summary-badge";
  badge.className = "dependency-status-badge";
  summary.append(summaryIcon, summaryCopy, checked, badge);

  const listSection = document.createElement("section");
  listSection.className = "dependency-list-section";
  const listTitle = document.createElement("h3");
  listTitle.dataset.i18n = "tools.dependencies.installedTitle";
  listTitle.textContent = t("tools.dependencies.installedTitle");
  const list = document.createElement("div");
  list.id = "tools-status-cards";
  list.className = "dependency-list";
  list.setAttribute("role", "list");
  const toolbar = document.createElement("div");
  toolbar.className = "dependency-toolbar";
  toolbar.append(listTitle);
  for (const action of ["install", "repair", "update"]) {
    const button = createButton({
      id: "tools-batch-" + action,
      labelKey: "tools.batch." + action,
    });
    button.hidden = true;
    toolbar.append(button);
  }
  const notice = document.createElement("p");
  notice.id = "tools-notice";
  notice.setAttribute("role", "status");
  listSection.append(notice, toolbar, list);

  const location = document.createElement("section");
  location.className = "dependency-location";
  const locationTitle = document.createElement("h3");
  locationTitle.dataset.i18n = "tools.location.title";
  locationTitle.textContent = t("tools.location.title");
  const locationSurface = document.createElement("div");
  locationSurface.className = "dependency-location__surface";
  const pathWrap = document.createElement("div");
  pathWrap.className = "dependency-location__path";
  pathWrap.appendChild(createIcon("fa-regular fa-folder"));
  const pathValue = document.createElement("span");
  pathValue.id = "ti-tools-location-path";
  pathWrap.appendChild(pathValue);
  const locationActions = document.createElement("div");
  locationActions.className = "dependency-location__actions";
  const openButton = createButton({
    id: "ti-tools-location-open",
    icon: "fa-regular fa-folder-open",
    titleKey: "tools.location.open",
  });
  const revealButton = createButton({
    id: "ti-tools-location-reveal",
    icon: "fa-solid fa-folder-tree",
    labelKey: "tools.location.reveal.generic",
    titleKey: "tools.location.reveal.generic",
  });
  const copyButton = createButton({
    id: "ti-tools-location-copy",
    icon: "fa-regular fa-copy",
    titleKey: "tools.location.copy",
  });
  [openButton, revealButton, copyButton].forEach((button) => {
    button.dataset.bsToggle = "tooltip";
    button.dataset.bsPlacement = "top";
  });
  locationActions.append(openButton, revealButton, copyButton);
  locationSurface.append(pathWrap, locationActions);
  const locationError = document.createElement("p");
  locationError.id = "tools-location-error";
  locationError.className = "dependency-location__error";
  locationError.hidden = true;
  location.append(locationTitle, locationSurface, locationError);

  const advanced = document.createElement("section");
  advanced.className = "dependency-advanced";
  const advancedToggle = createButton({
    id: "tools-advanced-toggle",
    className: "dependency-advanced__toggle",
    titleKey: "tools.advanced.toggle",
  });
  advancedToggle.setAttribute("aria-expanded", "false");
  advancedToggle.setAttribute("aria-controls", "tools-advanced-panel");
  const advancedCopy = document.createElement("span");
  advancedCopy.className = "dependency-advanced__copy";
  const advancedTitle = document.createElement("strong");
  advancedTitle.dataset.i18n = "tools.more";
  advancedTitle.textContent = t("tools.more");
  const advancedDescription = document.createElement("small");
  advancedDescription.dataset.i18n = "tools.advanced.description";
  advancedDescription.textContent = t("tools.advanced.description");
  advancedCopy.append(advancedTitle, advancedDescription);
  advancedToggle.append(advancedCopy, createIcon("fa-solid fa-chevron-down"));
  const advancedPanel = document.createElement("div");
  advancedPanel.id = "tools-advanced-panel";
  advancedPanel.className = "dependency-advanced__panel";
  advancedPanel.hidden = true;
  const chooseButton = createButton({
    id: "ti-tools-location-choose",
    icon: "fa-solid fa-folder-plus",
    labelKey: "tools.location.choose",
  });
  const resetButton = createButton({
    id: "ti-tools-location-reset",
    icon: "fa-solid fa-rotate-left",
    labelKey: "tools.location.reset",
  });
  const reinstallAll = createButton({
    id: "tools-install-btn",
    icon: "fa-solid fa-arrow-rotate-right",
    labelKey: "tools.button.force",
  });
  const autoLabel = document.createElement("label");
  autoLabel.className = "dependency-auto";
  const auto = document.createElement("input");
  auto.id = "tools-auto-check";
  auto.type = "checkbox";
  try {
    auto.checked = localStorage.getItem("toolsAutoCheck") === "1";
  } catch {}
  const autoText = document.createElement("span");
  autoText.dataset.i18n = "tools.autoCheck";
  autoText.textContent = t("tools.autoCheck");
  autoLabel.append(auto, autoText);
  const backgroundLabel = autoLabel.cloneNode(true);
  const background = backgroundLabel.querySelector("input");
  background.id = "tools-background";
  background.checked = enabled(BACKGROUND_KEY);
  auto.disabled = background.checked;
  const caption = backgroundLabel.querySelector("span");
  caption.dataset.i18n = "tools.background";
  caption.textContent = t("tools.background");
  const history = document.createElement("details");
  history.className = "dependency-history";
  const titleHistory = document.createElement("summary");
  titleHistory.dataset.i18n = "tools.history";
  titleHistory.textContent = t("tools.history");
  history.append(titleHistory, document.createElement("ol"));
  advancedPanel.append(
    autoLabel,
    backgroundLabel,
    chooseButton,
    resetButton,
    reinstallAll,
    createButton({ id: "tools-report", labelKey: "tools.report" }),
  );
  advanced.append(advancedToggle, advancedPanel);

  page.append(live, header, summary, listSection, location, history, advanced);
  section.appendChild(page);
  const elements = {
    panel: section.querySelector("#tools-panel"),
    live: section.querySelector("#tools-live-status"),
    checkButton: section.querySelector("#tools-check-btn"),
    summaryTitle: section.querySelector("#tools-summary-title"),
    summaryDescription: section.querySelector("#tools-summary-description"),
    summaryIcon: section.querySelector("#tools-summary-icon"),
    summaryBadge: section.querySelector("#tools-summary-badge"),
    lastChecked: section.querySelector("#tools-last-checked"),
    list: section.querySelector("#tools-status-cards"),
    locationPath: section.querySelector("#ti-tools-location-path"),
    locationError: section.querySelector("#tools-location-error"),
    locationOpen: section.querySelector("#ti-tools-location-open"),
    locationReveal: section.querySelector("#ti-tools-location-reveal"),
    locationCopy: section.querySelector("#ti-tools-location-copy"),
    locationChoose: section.querySelector("#ti-tools-location-choose"),
    locationReset: section.querySelector("#ti-tools-location-reset"),
    reinstallAll: section.querySelector("#tools-install-btn"),
    advancedToggle: section.querySelector("#tools-advanced-toggle"),
    advancedPanel: section.querySelector("#tools-advanced-panel"),
  };
  TOOL_DEFINITIONS.forEach((definition) =>
    elements.list.appendChild(createToolRow(definition)),
  );

  return elements;
}
