import { createButton } from "./controls.js";
export function bindMenu({ elements, state, on }) {
  const closeMenu = ({ restoreFocus = false } = {}) => {
    if (!state.openMenuId) return;
    const menu = elements.list.querySelector(
      `[data-tool-menu="${state.openMenuId}"]`,
    );
    const trigger = state.menuTrigger;
    menu.hidden = true;
    trigger?.setAttribute("aria-expanded", "false");
    state.openMenuId = null;
    state.menuTrigger = null;
    if (restoreFocus) trigger?.focus();
  };

  const addMenuItem = (menu, { action, icon, labelKey, disabled = false }) => {
    const item = createButton({
      className: "dependency-row__menu-item",
      icon,
      labelKey,
      titleKey: null,
    });
    item.dataset.toolAction = action;
    item.setAttribute("role", "menuitem");
    item.disabled = disabled;
    menu.appendChild(item);
  };

  const rebuildMenu = (tool, menu) => {
    menu.replaceChildren();
    if (tool.executablePath && tool.installed) {
      addMenuItem(menu, {
        action: "copy-path",
        icon: "fa-regular fa-copy",
        labelKey: "tools.location.copy",
      });
    }
    if (tool.installed) {
      if (tool.id !== "ffprobe" && tool.sourceMode !== "system")
        addMenuItem(menu, {
          action: "reinstall",
          icon: "fa-solid fa-arrow-rotate-right",
          labelKey: "tools.menu.reinstall",
          disabled: tool.isUpdating || !navigator.onLine,
        });
      addMenuItem(menu, {
        action: "reveal",
        icon: "fa-regular fa-folder-open",
        labelKey: "tools.menu.reveal",
        disabled: !tool.executablePath,
      });
      addMenuItem(menu, {
        action: "copy-version",
        icon: "fa-regular fa-copy",
        labelKey: "tools.menu.copyVersion",
        disabled: !tool.currentVersion,
      });
    }
    addMenuItem(menu, {
      action: "site",
      icon: "fa-solid fa-arrow-up-right-from-square",
      labelKey: "tools.link.openSite",
    });
  };

  on(document, "click", (event) => {
    if (!state.openMenuId) return;
    const insideCurrentMenu = event.target.closest?.(
      `[data-tool-menu="${state.openMenuId}"], [data-tool-menu-trigger="${state.openMenuId}"]`,
    );
    if (!insideCurrentMenu) closeMenu();
  });
  on(
    document,
    "keydown",
    (event) => {
      const isEscape =
        event.key === "Escape" ||
        event.key === "Esc" ||
        event.code === "Escape";
      if (isEscape && state.openMenuId) {
        event.preventDefault();
        event.stopPropagation();
        closeMenu({ restoreFocus: true });
        return;
      }
      if (
        state.openMenuId &&
        ["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)
      ) {
        const menu = elements.list.querySelector(
          `[data-tool-menu="${state.openMenuId}"]`,
        );
        const items = Array.from(
          menu?.querySelectorAll('[role="menuitem"]:not(:disabled)') || [],
        );
        if (!items.length) return;
        event.preventDefault();
        event.stopPropagation();
        const currentIndex = items.indexOf(document.activeElement);
        const nextIndex =
          event.key === "Home"
            ? 0
            : event.key === "End"
              ? items.length - 1
              : event.key === "ArrowUp"
                ? (currentIndex - 1 + items.length) % items.length
                : (currentIndex + 1) % items.length;
        items[nextIndex].focus();
      }
    },
    true,
  );
  on(elements.list, "click", async (event) => {
    const trigger = event.target.closest?.("[data-tool-menu-trigger]");
    if (trigger) {
      event.stopPropagation();
      const toolId = trigger.dataset.toolMenuTrigger;
      if (state.openMenuId === toolId) {
        closeMenu();
        return;
      }
      closeMenu();
      const menu = elements.list.querySelector(`[data-tool-menu="${toolId}"]`);
      state.openMenuId = toolId;
      state.menuTrigger = trigger;
      menu.hidden = false;
      trigger.setAttribute("aria-expanded", "true");
      menu.querySelector('[role="menuitem"]:not(:disabled)')?.focus();
      return;
    }
  });

  return { closeMenu, rebuildMenu };
}
