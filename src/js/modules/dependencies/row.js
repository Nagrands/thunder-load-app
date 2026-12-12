import { t } from "../i18n.js";
import { createSourceControls } from "./sourceControls.js";
import { createButton, createIcon } from "./controls.js";
export function createToolRow(definition) {
  const row = document.createElement("article");
  row.className = "dependency-row";
  row.dataset.tool = definition.id;
  row.setAttribute("role", "listitem");

  const icon = document.createElement("span");
  icon.className = "dependency-row__icon";
  icon.appendChild(createIcon(definition.iconClass));
  const identity = document.createElement("div");
  identity.className = "dependency-row__identity";
  const name = document.createElement("strong");
  name.textContent = definition.displayName;
  const version = document.createElement("span");
  version.className = "dependency-row__version";
  const purpose = document.createElement("small");
  purpose.dataset.i18n = "tools.purpose." + definition.id;
  purpose.textContent = t(purpose.dataset.i18n);
  identity.append(name, purpose, version);
  const primary = createButton({ className: "dependency-row__primary" });
  const diagnostics = document.createElement("details");
  diagnostics.className = "dependency-row__details";
  const label = document.createElement("summary");
  label.dataset.i18n = "tools.diagnostics";
  label.textContent = t(label.dataset.i18n);
  diagnostics.append(
    label,
    document.createElement("div"),
    createSourceControls(definition),
  );
  const status = document.createElement("span");
  status.className = "dependency-status-badge dependency-row__status";
  const menuButton = createButton({
    className: "dependency-row__menu-button",
    icon: "fa-solid fa-ellipsis",
    titleKey: "tools.menu.open",
  });
  menuButton.dataset.toolMenuTrigger = definition.id;
  menuButton.setAttribute("aria-haspopup", "menu");
  menuButton.setAttribute("aria-expanded", "false");
  const menu = document.createElement("div");
  menu.className = "dependency-row__menu";
  menu.dataset.toolMenu = definition.id;
  menu.setAttribute("role", "menu");
  menu.hidden = true;
  const error = document.createElement("p");
  error.className = "dependency-row__error";
  error.hidden = true;
  const progress = document.createElement("div");
  progress.className = "dependency-row__progress";
  progress.hidden = true;
  const bar = document.createElement("progress");
  bar.setAttribute("aria-label", definition.displayName);
  progress.append(
    bar,
    document.createElement("span"),
    createButton({
      labelKey: "tools.cancelDownload",
      className: "dependency-cancel",
    }),
  );
  row.append(
    icon,
    identity,
    status,
    primary,
    menuButton,
    menu,
    progress,
    error,
    diagnostics,
  );
  return row;
}
