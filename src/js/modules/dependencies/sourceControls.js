import { enabled, autoKey, BACKGROUND_KEY } from "./updateScheduler.js";
import { t } from "../i18n.js";
import { formatVersion } from "./model.js";
import { showConfirmationDialog } from "../modals.js";

export function createSourceControls(definition) {
  const panel = document.createElement("section");
  panel.className = "dependency-source";
  if (definition.id === "ffprobe") {
    panel.dataset.i18n = "tools.source.paired";
    panel.textContent = t(panel.dataset.i18n);
    return panel;
  }
  const label = document.createElement("label");
  const caption = document.createElement("span");
  caption.dataset.i18n = "tools.source.title";
  caption.textContent = t(caption.dataset.i18n);
  const select = document.createElement("select");
  select.dataset.sourceFor = definition.id;
  for (const mode of ["auto", "managed", "system"]) {
    const option = document.createElement("option");
    option.value = mode;
    option.dataset.i18n = "tools.mode." + mode;
    option.textContent = t(option.dataset.i18n);
    select.append(option);
  }
  label.append(caption, select);
  const rollback = document.createElement("button");
  rollback.type = "button";
  rollback.dataset.toolAction = "rollback";
  rollback.hidden = true;
  const option = document.createElement("label");
  const auto = document.createElement("input");
  auto.type = "checkbox";
  auto.dataset.autoFor = definition.id;
  auto.checked = enabled(autoKey(definition.id));
  const text = document.createElement("span");
  text.dataset.i18n = "tools.autoUpdate";
  text.textContent = t("tools.autoUpdate");
  option.append(auto, text);
  panel.append(label, rollback, option);
  return panel;
}

export function renderSourceControls(row, tool, busy) {
  const select = row.querySelector("[data-source-for]");
  if (!select) return;
  select.value = tool.sourceMode;
  select.disabled = busy;
  const auto = row.querySelector("[data-auto-for]");
  auto.checked = enabled(autoKey(tool.id));
  auto.disabled = busy;
  auto.parentElement.hidden =
    !enabled(BACKGROUND_KEY) ||
    tool.skipUpdates ||
    tool.source !== "preferred" ||
    !tool.installed;
  const rollback = row.querySelector('[data-tool-action="rollback"]');
  rollback.hidden = !tool.previousVersion || tool.sourceMode === "system";
  rollback.disabled = busy;
  rollback.textContent = t("tools.restoreVersion", {
    version: formatVersion(tool.id, tool.previousVersion),
  });
}

export async function confirmRollback(tool) {
  return showConfirmationDialog({
    title: t("tools.restoreVersion", {
      version: formatVersion(tool.id, tool.previousVersion),
    }),
    message: t("tools.restoreMessage", {
      tool: tool.id === "ffmpeg" ? "FFmpeg + ffprobe" : tool.displayName,
    }),
    subtitle: enabled(autoKey(tool.id)) ? t("tools.autoPauseConfirm") : "",
    confirmText: t("tools.menu.rollback"),
    cancelText: t("tools.confirm.force.cancel"),
    tone: "danger",
  });
}
