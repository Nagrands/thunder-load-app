import { t } from "../i18n.js";
export function createIcon(className) {
  const icon = document.createElement("i");
  icon.className = className;
  icon.setAttribute("aria-hidden", "true");
  return icon;
}

export function createButton({
  id,
  className = "",
  icon,
  labelKey,
  titleKey = labelKey,
}) {
  const button = document.createElement("button");
  button.type = "button";
  if (id) button.id = id;
  if (className) button.className = className;
  if (icon) button.appendChild(createIcon(icon));
  if (labelKey) {
    const label = document.createElement("span");
    label.dataset.i18n = labelKey;
    label.textContent = t(labelKey);
    button.appendChild(label);
  }
  if (titleKey) {
    button.dataset.i18nTitle = titleKey;
    button.dataset.i18nAria = titleKey;
    button.title = t(titleKey);
    button.setAttribute("aria-label", t(titleKey));
  }
  return button;
}
