import { t } from "./i18n.js";
import { dismissHolidayTheme } from "./themeManager.js";

const modes = ["light", "dark", "system"];
const accents = {
  purple: "172, 156, 255",
  blue: "114, 167, 255",
  teal: "99, 201, 186",
  amber: "231, 174, 106",
  pink: "233, 151, 181",
};

export function initAppearance() {
  const containers = document.querySelectorAll("[data-appearance]");
  const system = window.matchMedia?.("(prefers-color-scheme: light)");
  const root = document.documentElement;
  function sync() {
    const mode = localStorage.getItem("appearanceMode") || "dark";
    const accent = localStorage.getItem("appearanceAccent");

    root.dataset.mode =
      mode === "system" ? (system?.matches ? "light" : "dark") : mode;
    const light = root.dataset.mode === "light";
    const selectedAccent = Object.hasOwn(accents, accent)
      ? accent
      : light || root.dataset.theme === "dark"
        ? "purple"
        : null;
    if (light) root.dataset.accent = selectedAccent;
    else delete root.dataset.accent;
    // Inline dark palette values would override the light CSS palette.
    if (!light && Object.hasOwn(accents, accent)) {
      root.style.setProperty("--color-accent-rgb", accents[accent]);
      root.style.setProperty("--color-accent", "rgb(var(--color-accent-rgb))");
    } else {
      root.style.removeProperty("--color-accent-rgb");
      root.style.removeProperty("--color-accent");
    }
    for (const panel of containers) {
      for (const button of panel.querySelectorAll("button")) {
        button.setAttribute(
          "aria-pressed",
          String(
            button.value ===
              (button.dataset.key === "appearanceMode" ? mode : selectedAccent),
          ),
        );
      }
    }
  }
  for (const panel of containers) {
    for (const [key, values] of [
      ["appearanceMode", modes],
      ["appearanceAccent", Object.keys(accents)],
    ]) {
      const row = document.createElement("div");
      const isMode = key === "appearanceMode";
      row.className = isMode ? "mode-options" : "accent-options";
      const label = document.createElement("strong");
      label.dataset.i18n = isMode ? "settings.appearance.theme" : "mode.accent";
      label.textContent = t(label.dataset.i18n);
      row.append(label);
      for (const value of values) {
        const button = document.createElement("button");
        button.type = "button";
        button.value = value;
        button.dataset.key = key;
        if (isMode) {
          button.dataset.i18n = "mode." + value;
          button.textContent = t(button.dataset.i18n);
        } else {
          button.style.setProperty("--sample", accents[value]);
          button.dataset.i18nAria = button.dataset.i18nTitle =
            "accent." + value;
          button.ariaLabel = button.title = t(button.dataset.i18nAria);
        }
        button.onclick = () => {
          dismissHolidayTheme();
          localStorage.setItem(key, value);
          sync();
        };
        row.append(button);
      }
      panel.append(row);
    }
  }
  document.getElementById("reset-theme")?.addEventListener("click", () => {
    localStorage.removeItem("appearanceAccent");
    localStorage.removeItem("appearanceMode");
    sync();
  });
  new MutationObserver(sync).observe(root, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  system?.addEventListener("change", sync);
  sync();
}
