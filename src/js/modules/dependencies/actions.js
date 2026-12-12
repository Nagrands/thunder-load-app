import { autoKey, enabled } from "./updateScheduler.js";
import { t } from "../i18n.js";
import { showConfirmationDialog } from "../modals.js";
import { batchErrorKey, getOperation, runBatch } from "./store.js";
import { TOOL_DEFINITIONS } from "./model.js";
import { confirmRollback } from "./sourceControls.js";
const ACTION_COOLDOWN_MS = 350;
export function bindActions({
  state,
  elements,
  on,
  render,
  announce,
  refresh,
  checkUpdates,
  closeMenu,
  setLocationError,
}) {
  const runToolAction = async (tool, action) => {
    if (!tool || tool.isUpdating || !navigator.onLine) return;
    const cooldownKey = `${tool.id}:${action}`;
    const now = Date.now();
    if ((state.cooldowns.get(cooldownKey) || 0) > now) return;
    state.cooldowns.set(cooldownKey, now + ACTION_COOLDOWN_MS);

    if (action === "reinstall") {
      const confirmed = await showConfirmationDialog({
        title: t("tools.confirm.single.title", { tool: tool.displayName }),
        subtitle: t("tools.confirm.force.subtitle"),
        message: t("tools.confirm.single.message", {
          tool: tool.displayName,
        }),
        confirmText: t("tools.confirm.force.confirm"),
        cancelText: t("tools.confirm.force.cancel"),
        tone: "danger",
      });
      if (!confirmed) return;
    }

    await executeBatch([tool], action);
  };

  async function executeBatch(targets, action) {
    if (
      !targets.length ||
      getOperation() ||
      (action !== "rollback" && !navigator.onLine)
    )
      return;
    state.notice = "";
    try {
      const result = await runBatch(
        targets.map((tool) => tool.id),
        action === "repair" ? "install" : action,
      );
      const key = batchErrorKey(result);
      if (key) {
        state.notice = t(key);
        if (result.failed.length) {
          state.notice +=
            " · " +
            result.failed
              .map(
                (id) =>
                  TOOL_DEFINITIONS.find((tool) => tool.id === id)
                    ?.displayName || id,
              )
              .join(", ");
        }
      } else if (action === "rollback") {
        const key = autoKey(targets[0].id);
        state.notice = t("tools.restored");
        if (enabled(key)) {
          localStorage.removeItem(key);
          state.notice += " · " + t("tools.autoPaused");
        }
      } else announce(t("tools.toast.installSuccess"));
    } catch {
      state.notice = t("tools.toast.installError");
    }
    if (!state.active) {
      try {
        await window.electron.invoke(
          "toast",
          state.notice || t("tools.toast.installSuccess"),
          state.notice ? "warning" : "success",
        );
      } catch {}
    }
    render();
  }

  on(elements.reinstallAll, "click", async () => {
    const confirmed = await showConfirmationDialog({
      title: t("tools.confirm.force.title"),
      subtitle: t("tools.confirm.force.subtitle"),
      message: t("tools.confirm.force.message"),
      confirmText: t("tools.confirm.force.confirm"),
      cancelText: t("tools.confirm.force.cancel"),
      tone: "danger",
    });
    if (!confirmed) return;
    await executeBatch(
      state.tools.filter((tool) => tool.sourceMode !== "system"),
      "reinstall",
    );
  });
  on(elements.list, "change", async (event) => {
    const select = event.target.closest("[data-source-for]");
    if (!select || state.settingSource || getOperation()) return;
    const payload = { id: select.dataset.sourceFor, mode: select.value };
    state.settingSource = true;
    state.notice = "";
    render();
    try {
      const result = await window.electron.tools.setSource(payload);
      if (result?.code === "dependenciesBusy") {
        state.notice = t("tools.inUse");
        return;
      }
      if (!result?.success) throw new Error(result?.error);
      await refresh({ force: true });
    } catch {
      state.notice = t("tools.source.unavailable");
    } finally {
      state.settingSource = false;
      render();
    }
  });
  on(elements.list, "click", async (event) => {
    const actionButton = event.target.closest?.("[data-tool-action]");
    if (!actionButton) return;
    const row = actionButton.closest("[data-tool]");
    const tool = state.tools.find((entry) => entry.id === row?.dataset.tool);
    const action = actionButton.dataset.toolAction;
    closeMenu({ restoreFocus: true });
    if (!tool) return;
    if (action === "rollback") {
      if (tool.previousVersion && (await confirmRollback(tool)))
        await executeBatch([tool], "rollback");
    } else if (action === "check")
      await checkUpdates(tool.id === "ffprobe" ? "ffmpeg" : tool.id);
    else if (["install", "repair", "update", "reinstall"].includes(action)) {
      await runToolAction(tool, action);
    } else if (action === "reveal" && tool.executablePath) {
      await window.electron?.tools?.showInFolder?.(tool.executablePath);
    } else if (action === "copy-path" && tool.executablePath) {
      try {
        await navigator.clipboard.writeText(tool.executablePath);
        announce(t("tools.location.copied"));
      } catch {
        state.notice = t("tools.copyFailed");
        render();
      }
    } else if (action === "copy-version" && tool.currentVersion) {
      await navigator.clipboard.writeText(tool.currentVersion).catch(() => {});
      announce(t("tools.version.copied"));
    } else if (action === "site") {
      const definition = TOOL_DEFINITIONS.find(({ id }) => id === tool.id);
      window.electron?.openExternal?.(definition?.site);
    }
  });
  const chooseDirectory = async () => {
    try {
      const dialogResult = await window.electron?.invoke?.(
        "dialog:choose-tools-dir",
      );
      const selected =
        dialogResult?.filePaths?.[0] ||
        dialogResult?.paths?.[0] ||
        (typeof dialogResult === "string" ? dialogResult : "");
      if (!selected) return;
      const result = await window.electron?.tools?.setLocation?.(selected);
      if (result?.code === "dependenciesBusy")
        return setLocationError(t("tools.inUse"));
      if (result?.success !== true) throw new Error(result?.error);
      await refresh({ force: true });
    } catch {
      setLocationError(t("tools.location.setError"));
    }
  };

  on(elements.locationOpen, "click", async () => {
    const result = await window.electron?.tools?.openLocation?.();
    if (result?.success !== true) {
      setLocationError(t("tools.location.openError"));
    }
  });
  on(elements.locationReveal, "click", async () => {
    const result = await window.electron?.tools?.showInFolder?.(state.location);
    if (result?.success !== true) {
      setLocationError(t("tools.location.revealError"));
    }
  });
  on(elements.locationCopy, "click", async () => {
    try {
      await navigator.clipboard.writeText(state.location);
      announce(t("tools.location.copied"));
    } catch {
      announce(t("tools.location.copyError"));
    }
  });
  on(elements.locationChoose, "click", chooseDirectory);
  on(elements.locationReset, "click", async () => {
    const result = await window.electron?.tools?.resetLocation?.();
    if (result?.success !== true) {
      setLocationError(
        t(
          result?.code === "dependenciesBusy"
            ? "tools.inUse"
            : "tools.location.resetError",
        ),
      );
      return;
    }
    await refresh({ force: true });
  });

  return { executeBatch };
}
